const { queryDatabase } = require("../../config/db");
const { TABLES } = require("../../config/tables");
const { ERROR_MESSAGES, SUCCESS_MESSAGES } = require("../../utils/errors");
const multer = require('multer');
const path = require('path');
const cloudinary = require('../../config/cloudinary');
// const {getDepositEmail} = require('../../utils/email');

// Multer configuartion
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
  },
  fileFilter: (req, file, cb) => {
    const filetypes = /jpeg|jpg|png|pdf/;
    const extname = filetypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = filetypes.test(file.mimetype);
    if (extname && mimetype) {
      return cb(null, true);
    }
    cb(new Error('Only images and PDFs are allowed!'));
  }
});

// Cloudinary upload with sanitized folder name
const uploadToCloudinary = (fileBuffer, folder, filename) => {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const maxAttempts = 3;
    const initialTimeout = 120000; // 120 seconds

    const attemptUpload = () => {
      attempts++;
      console.log(`Attempt ${attempts} for ${filename}`);

      // Sanitize folder name: trim whitespace and replace invalid characters
      const sanitizedFolder = folder.trim().replace(/[^a-zA-Z0-9-_]/g, '_');

      const uploadOptions = {
        folder: `deposits/${sanitizedFolder}`,
        resource_type: 'auto',
        timeout: initialTimeout + (attempts * 30000),
        public_id: `${filename}_${Date.now()}`,
        overwrite: false
      };

      const uploadStream = cloudinary.uploader.upload_stream(
        uploadOptions,
        (error, result) => {
          if (error) {
            console.error(`Upload attempt ${attempts} failed:`, error.message);
            if (attempts < maxAttempts && (error.message.includes('timeout') || error.http_code === 499)) {
              setTimeout(attemptUpload, 3000 * attempts); // Progressive delay
            } else {
              reject(new Error(`Cloudinary upload failed after ${attempts} attempts: ${error.message}`));
            }
          } else {
            console.log(`Upload successful on attempt ${attempts}`);
            resolve(result.secure_url);
          }
        }
      );

      uploadStream.on('error', (streamError) => {
        console.error(`Stream error on attempt ${attempts}:`, streamError.message);
        if (attempts < maxAttempts) {
          setTimeout(attemptUpload, 3000 * attempts);
        } else {
          reject(streamError);
        }
      });

      const timeoutId = setTimeout(() => {
        uploadStream.destroy(new Error('Custom timeout exceeded'));
      }, uploadOptions.timeout);

      uploadStream.on('finish', () => clearTimeout(timeoutId));
      uploadStream.end(fileBuffer);
    };

    attemptUpload();
  });
};


const depositPaymentUpload = upload.single('payment_screenshot');

// Initalize the deposit request
const createDeposit = async (req, res) => {
  try {
    const {
      user_id,
      username,
      email,
      payment_method,
      transaction_id,
      enter_amount,
      upi_id,
      usdt_address,
      bank_account_number,
      bank_holder_name,
      bank_name
    } = req.body;
 const ALLOWED_PAYMENT_METHODS = ["upi", "usdt", "bitcoin", "usdttrc20", "usdterc20"];
     const normalizedMethod = payment_method?.trim().toLowerCase().replace(/\s+/g, "_");
     if (!ALLOWED_PAYMENT_METHODS.includes(normalizedMethod)) {
  return res.status(400).json({
    status: "error",
    message: "Invalid payment method"
  });
}
    // Validate required fields
    if (!user_id || !username || !email || !payment_method || !transaction_id || !enter_amount) {
      return res.status(400).json({
        status: 'error',
        error: 'MISSING_FIELDS',
        message: ERROR_MESSAGES.MISSING_FIELDS,
      });
    }

    // Upload screenshot (optional but recommended)
    let payment_screenshot = null;
    if (req.file) {
      try {
        const fileBuffer = req.file.buffer;
        const originalName = req.file.originalname;
        console.log(`Uploading payment_screenshot (${req.file.size} bytes)`);

        payment_screenshot = await uploadToCloudinary(fileBuffer, user_id, originalName);
        console.log(`Successfully uploaded payment_screenshot: ${payment_screenshot}`);
      } catch (uploadError) {
        console.error('Error uploading payment_screenshot:', uploadError);
        return res.status(500).json({
          success: false,
          message: 'Failed to upload payment screenshot',
          error: uploadError.message
        });
      }
    }

    // --- Currency & Fee Calculation ---
    const enterAmountNum = parseFloat(enter_amount);
    const settingsQuery = `SELECT inr_value,deposit_fee FROM ${TABLES.ADMIN_PANEL_RATE_SETTINGS} LIMIT 1`
    const [settings] = await queryDatabase(settingsQuery);

    if(!settings){
      return res.status(500).json({
          status:"error",
          message:"Deposit Admin table not found",
      });
    }
      const feePercentage = parseFloat(settings[0].deposit_fee);

    const fee = (enterAmountNum * (feePercentage / 100)).toFixed(2);
    const rate = parseFloat(settings[0].inr_value);  // 1 USD = 90 INR (example rate)

    let currency_name = "INR";
    let requested_amount_usd = null;
    let transfer_amount_usd = null;

    // const normalizedMethod = payment_method.trim().toLowerCase().replace(/\s+/g, "_");

    if (normalizedMethod === "usdt" || normalizedMethod === "bitcoin" || normalizedMethod === "usdttrc20" || normalizedMethod === "usdterc20" ) {
      currency_name = "USD";
      requested_amount_usd = enterAmountNum;
      transfer_amount_usd = (enterAmountNum - fee).toFixed(2);
    } else if (["upi", "bank_transfer"].includes(normalizedMethod)) {
      currency_name = "INR";
      requested_amount_usd = (enterAmountNum / rate).toFixed(2);
      const fee_usd = (fee / rate).toFixed(2);
      transfer_amount_usd = (requested_amount_usd - fee_usd).toFixed(2);
    }

    // --- SQL Insert ---
    const query = `
      INSERT INTO ${TABLES.USER_DEPOSIT_TRANSACTION} 
      (user_id, username, email, payment_method, currency_name, transaction_id, enter_amount,
       requested_amount_usd, transfer_amount_usd, fee, fee_percentage,
       deposit_request_at, deposit_status, deposit_reject_reason, deposit_verified_at,
       upi_id, usdt_address, bank_account_number, bank_holder_name, bank_name, payment_screenshot) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), 'Pending', NULL, NULL, ?, ?, ?, ?, ?, ?)`;

        const [result] = await queryDatabase(query, [
      user_id,
      username,
      email,
      payment_method,
      currency_name,
      transaction_id,
      enterAmountNum,
      requested_amount_usd,
      transfer_amount_usd,
      fee,
      feePercentage,
      upi_id || null,
      usdt_address || null,
      bank_account_number || null,
      bank_holder_name || null,
      bank_name || null,
      payment_screenshot
    ]);
    console.log("Deposit Inserted:", result.insertId);

    res.json({
      status: "success",
      message: SUCCESS_MESSAGES.DEPOSIT_CREATED,
      deposit_id: result.insertId,
      payment_screenshot
    });

    } catch (error) {
      console.error("Failed to create deposit:", error);
     res.status(500).json({
            status: "error",
            message: ERROR_MESSAGES.DEPOSIT_CREATION_FAILED,
            error: error.message
        });
    }
  };

// Fetch deposit by ID
const getDepositById = async (req, res) => {
  try {
    const { id } = req.params;

    const sql = `SELECT deposit_id, user_id, username, payment_method, currency_name, transaction_id,
                 enter_amount, requested_amount_usd, transfer_amount_usd, fee, fee_percentage, payment_screenshot,
                 deposit_request_at, deposit_status, deposit_reject_reason, deposit_verified_at,
                 upi_id, usdt_address, bank_account_number, bank_holder_name, bank_name,
                 verified_by_admin_id, verified_by_admin_name
                 FROM ${TABLES.USER_DEPOSIT_TRANSACTION}
                 WHERE deposit_id = ?`;

    const [rows] = await queryDatabase(sql, [id]);

    if (rows.length === 0) {
      return res.status(404).json({
        status: "error",
        message: "Deposit not found",
      });
    }

    res.json(rows[0]);
  } catch (error) {
    console.error("Failed to fetch deposit by ID:", error);
    res.status(500).json({
      status: "error",
      message: "Failed to fetch deposit",
      error: error.message,
    });
  }
};

// Fetch deposits list by user ID
const getDepositsByUserId = async (req, res) => {

  try {
    const { id } = req.params
    const sql = `select deposit_id, user_id, payment_method, transaction_id, transfer_amount_usd, enter_amount, requested_amount_usd, deposit_status, deposit_request_at, deposit_reject_reason from ${TABLES.USER_DEPOSIT_TRANSACTION} where user_id=? ORDER BY deposit_request_at  DESC`
    const [rows] = await queryDatabase(sql, [id])

    const totalAmount = rows.reduce((sum, dep) => sum + Number(dep.transfer_amount_usd), 0)

    res.json({
      deposit: rows,
      totalAmount
    })
  } catch (error) {
    console.error("Failed to fetch the error", error);
    res.status(500).json({ status: "error", message: error.message })

  }
}

// Fetch all deposits
const getAllDepositList = async (req, res) => {
    try {
        const sql = `SELECT o.deposit_id, o.user_id, o.username, o.email, o.payment_method, o.currency_name, o.transaction_id,
             o.enter_amount, o.requested_amount_usd, o.transfer_amount_usd, o.fee, o.fee_percentage,
             o.deposit_request_at, o.deposit_status, o.deposit_reject_reason, o.deposit_verified_at,
             o.upi_id, o.usdt_address, o.bank_account_number, o.bank_holder_name, o.bank_name, u.is_lp_added,
             o.verified_by_admin_id, o.verified_by_admin_name
      FROM ${TABLES.USER_DEPOSIT_TRANSACTION} o JOIN ${TABLES.REGISTER} u ON u.id = o.user_id ORDER BY o.deposit_request_at  DESC`

        const [rows] = await queryDatabase(sql)
        res.json(rows);
    } catch (error) {
        console.error("Failed to fetch deposit", error);
        res.status(500).json({
            status: "error",
            message: ERROR_MESSAGES.DEPOSIT_FETCH_FAILED,
            error: error.message,
        })
    }
}

// Update deposit by ID
const updateDepositByID = async (req, res) => {
    try {
        const { id } = req.params;
        const { deposit_status, deposit_reject_reason, verified_by_admin_id, verified_by_admin_name } = req.body;
        if (!deposit_status) {
            return res.status(400).json({
                status: "error",
                message: ERROR_MESSAGES.MISSING_FIELDS,
            })
        }

         // Fetch deposit + user details
        const [rows] = await queryDatabase(
          `
            SELECT 
              d.deposit_id,
              d.transfer_amount_usd,
              d.user_id,
              u.email AS user_email,
              u.username
            FROM ${TABLES.USER_DEPOSIT_TRANSACTION} d
            JOIN ${TABLES.REGISTER} u ON d.user_id = u.id
            WHERE d.deposit_id = ?
          `,
          [id]
        );

        if (!rows || rows.length === 0) {
          return res.status(404).json({
            status: "error",
            message: "Deposit record not found."
          });
        }

        const deposit = rows[0];

        const sql = `
      UPDATE ${TABLES.USER_DEPOSIT_TRANSACTION}
      SET deposit_status = ?, deposit_reject_reason = ?, 
          deposit_verified_at = CASE WHEN ? IN ('completed', 'rejected') THEN NOW() ELSE deposit_verified_at END,
          verified_by_admin_id = ?,
          verified_by_admin_name = ?
      WHERE deposit_id = ?
    `;

        await queryDatabase(sql, [deposit_status, deposit_reject_reason || null, deposit_status, verified_by_admin_id || null, verified_by_admin_name || null, id])

        res.json({
            status: "success",
            message: SUCCESS_MESSAGES.DEPOSIT_UPDATED
        })

        // email
        // await getDepositEmail({
        //   toEmail: deposit.user_email,
        //   username: deposit.username,
        //   amount: deposit.transfer_amount_usd,
        //   status: deposit_status,
        //   reject_reason: deposit_reject_reason || null,
        // });
    } catch (error) {
        console.error("Failed to update deposit:", error);
        res.status(500).json({
            status: "error",
            message: ERROR_MESSAGES.DEPOSIT_UPDATE_FAILED,
            error: error.message,
        });
    }
};


module.exports = { createDeposit, depositPaymentUpload, getAllDepositList, updateDepositByID, getDepositById, getDepositsByUserId };
