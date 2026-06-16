const { queryDatabase } = require("../../config/db");
const { TABLES } = require("../../config/tables");
const { ERROR_MESSAGES, SUCCESS_MESSAGES } = require("../../utils/errors");
const multer = require("multer");
const path = require('path');
const cloudinary = require('../../config/cloudinary');
// const {getWithdrawalEmail} = require ("../../utils/email.js");


// Multer configuration 
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB Limit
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
        folder: `withdrawal/${sanitizedFolder}`,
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

const withdrawalPaymentUpload = upload.single('qr_payment_screenshot');


// ===== Create Withdrawal =====
const createWithdrawal = async (req, res) => {
  try {
    const {
      user_id,
      username,
      email,
      payment_method,
      requested_amount_usd,
      transfer_amount_usd,
      payment_address_upi_id,
      bank_account_holder_name,
      bank_account_number,
      bank_ifsc_code,
      bank_name,
      bank_branch_name,
      country
    } = req.body;

    if (!user_id || !username || !email || !payment_method || !requested_amount_usd || !transfer_amount_usd) {
      return res.status(400).json({
        status: 'error',
        error: 'MISSING_FIELDS',
        message: ERROR_MESSAGES.MISSING_FIELDS
      });
    }

    // Check if user has active trades
    const [activeTrades] = await queryDatabase(
      `SELECT trade_id FROM ${TABLES.LIVE_USERS_ORDERS} WHERE user_id = ? AND order_status = 'active'`,
      [user_id]
    );

    if (activeTrades.length > 0) {
      return res.status(400).json({
        status: "error",
        message: "You have active positions. Complete them and re-initiate your withdrawal.",
        error: "You have active positions. Complete them and re-initiate your withdrawal."
      });
    }

    // Fetch user balance
    const [user] = await queryDatabase(
      `SELECT wallet FROM ${TABLES.LIVE_USERS_WALLET} WHERE user_id = ?`,
      [user_id]
    );

    if (user.length === 0) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const currentBalance = parseFloat(user[0].wallet);

    // Check sufficient balance
    if (currentBalance < requested_amount_usd) {
      return res.status(400).json({
        success: false,
        message: "Insufficient balance",
      });
    }

    // Deduct amount
    const newBalance = currentBalance - requested_amount_usd;

    // Update balance
    await queryDatabase(
      `UPDATE ${TABLES.LIVE_USERS_WALLET} SET wallet = ? WHERE user_id = ?`,
      [newBalance, user_id]
    );

    // Upload QR screenshot to Cloudinary
    let qr_payment_screenshot = null;
    if (req.file) {
      try {
        const fileBuffer = req.file.buffer;
        const originalName = req.file.originalname;
        qr_payment_screenshot = await uploadToCloudinary(fileBuffer, user_id, `${originalName}`);
      } catch (error) {
        console.error('Error uploading withdrawal qr_screenshot', error);
        return res.status(500).json({
          status: 'error',
          message: 'Failed to upload the QR screenshot',
          error: error.message
        });
      }
    }

    // Specific checks per payment method
    if (payment_method === "bank_transfer") {
      if (!bank_account_holder_name || !bank_account_number || !bank_ifsc_code || !bank_name || !bank_branch_name || !country) {
        return res.status(400).json({ status: 'error', message: 'Missing bank details for bank transfer' });
      }
    } else if (payment_method === "upi") {
      if (!payment_address_upi_id) {
        return res.status(400).json({ status: 'error', message: 'Missing UPI ID for UPI payment' });
      }
    }

    // Fetch withdrawal fee from admin settings
    const settingsQuery = `SELECT withdrawal_fee FROM ${TABLES.ADMIN_PANEL_RATE_SETTINGS} LIMIT 1`;
    const [settings] = await queryDatabase(settingsQuery);
    if (!settings || settings.length === 0) {
      return res.status(500).json({
        status: "error",
        message: "Withdrawal fee is not found in Admin panel"
      });
    }
    const fee_percentage = parseFloat(settings[0].withdrawal_fee);
    const fee = parseFloat((requested_amount_usd * (fee_percentage / 100)).toFixed(2));

    // ✅ FIXED: 16 columns with ?  +  2 hardcoded  =  16 ? placeholders
    const sql = `
      INSERT INTO ${TABLES.USER_WITHDRAWAL_TRANSACTION} (
        user_id, username, email, payment_method, requested_amount_usd, transfer_amount_usd,
        fee, fee_percentage, payment_address_upi_id,
        bank_account_holder_name, bank_account_number, bank_ifsc_code, bank_name, bank_branch_name, country,
        qr_payment_screenshot, withdrawal_status, withdrawal_request_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NOW())
    `;

    // ✅ FIXED: Exactly 16 values matching 16 ? placeholders (removed duplicate bank_account_holder_name)
    const result = await queryDatabase(sql, [
      user_id,                                // 1
      username,                               // 2
      email,                                  // 3
      payment_method,                         // 4
      requested_amount_usd,                   // 5
      transfer_amount_usd || null,            // 6
      fee,                                    // 7
      fee_percentage,                         // 8
      payment_address_upi_id || null,         // 9
      bank_account_holder_name || null,       // 10
      bank_account_number || null,            // 11  ← FIXED: was duplicate bank_account_holder_name
      bank_ifsc_code || null,                 // 12
      bank_name || null,                      // 13
      bank_branch_name || null,               // 14
      country || null,                        // 15
      qr_payment_screenshot                   // 16  ← Now matches correctly
    ]);

    res.json({
      status: "success",
      message: SUCCESS_MESSAGES.WITHDRAWAL_CREATED,
      withdrawal_id: result.insertId,
      qr_payment_screenshot
    });

  } catch (error) {
    console.error("Failed to create withdrawal:", error);
    res.status(500).json({
      status: "error",
      message: ERROR_MESSAGES.WITHDRAWAL_CREATION_FAILED,
      error: error.message
    });
  }
};


// ===== Get All Withdrawals =====
const getWithdrawals = async (req, res) => {
  try {
    const sql = `
      SELECT w.withdrawal_id, w.user_id, w.username, w.email, w.payment_method, w.requested_amount_usd, w.transfer_amount_usd,
      w.fee, w.fee_percentage, w.payment_address_upi_id, w.withdrawal_status, w.withdrawal_verified_at, w.withdrawal_request_at, v.is_lp_added,
      w.verified_by_admin_id, w.verified_by_admin_name
      FROM ${TABLES.USER_WITHDRAWAL_TRANSACTION} w
      JOIN ${TABLES.REGISTER} v ON w.user_id = v.id
      ORDER BY w.withdrawal_request_at DESC
    `;

    const [rows] = await queryDatabase(sql);
    res.json(rows);

  } catch (error) {
    console.error("Failed to fetch withdrawals:", error);
    res.status(500).json({
      status: "error",
      message: ERROR_MESSAGES.WITHDRAWAL_FETCH_FAILED,
      error: error.message
    });
  }
};


// ===== Get Withdrawals by User ID =====
const getWithdrawalByUserId = async (req, res) => {
  try {
    const { userId } = req.params;

    const sql = `SELECT user_id, withdrawal_id, payment_method, withdrawal_status, requested_amount_usd, transfer_amount_usd, payment_address_upi_id, withdrawal_request_at, withdrawal_reject_reason FROM ${TABLES.USER_WITHDRAWAL_TRANSACTION} WHERE user_id = ? ORDER BY withdrawal_request_at DESC`;

    const [rows] = await queryDatabase(sql, [userId]);

    res.json({
      withdraw: rows,
    });

  } catch (error) {
    console.error("Failed to fetch user Withdrawals", error);
    res.status(500).json({ status: "error", message: "Failed to fetch withdrawals for user", error: error.message });
  }
};


// ===== Get Single Withdrawal by ID =====
const getWithdrawalById = async (req, res) => {
  try {
    const { id } = req.params;
    const sql = `
      SELECT withdrawal_id, user_id, username, email, payment_method, requested_amount_usd, transfer_amount_usd,
             fee, fee_percentage, payment_address_upi_id, qr_payment_screenshot, withdrawal_status,
             withdrawal_reject_reason, withdrawal_verified_at,
             bank_account_holder_name, bank_account_number, bank_ifsc_code, bank_name, bank_branch_name, country,
             withdrawal_request_at, verified_by_admin_id, verified_by_admin_name
      FROM ${TABLES.USER_WITHDRAWAL_TRANSACTION}
      WHERE withdrawal_id = ?
    `;

    const [rows] = await queryDatabase(sql, [id]);
    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: ERROR_MESSAGES.WITHDRAWAL_NOT_FOUND
      });
    }

    res.json(rows[0]);

  } catch (error) {
    console.error("Failed to fetch withdrawal:", error);
    res.status(500).json({
      status: "error",
      message: ERROR_MESSAGES.WITHDRAWAL_FETCH_FAILED,
      error: error.message
    });
  }
};


// ===== Update Withdrawal Status =====
const updateWithdrawalStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { withdrawal_status, withdrawal_reject_reason, verified_by_admin_id, verified_by_admin_name } = req.body;

    if (!withdrawal_status || !["pending", "completed", "rejected"].includes(withdrawal_status)) {
      return res.status(400).json({
        status: "error",
        message: ERROR_MESSAGES.WITHDRAWAL_UPDATE_FAILED
      });
    }

    // Fetch withdrawal + user details
    const [rows] = await queryDatabase(
      `
        SELECT 
          w.withdrawal_id,
          w.transfer_amount_usd,
          w.requested_amount_usd,
          w.user_id,
          u.email AS user_email,
          u.username
        FROM ${TABLES.USER_WITHDRAWAL_TRANSACTION} w
        JOIN ${TABLES.REGISTER} u ON w.user_id = u.id
        WHERE w.withdrawal_id = ?
      `,
      [id]
    );

    if (!rows || rows.length === 0) {
      return res.status(404).json({
        status: "error",
        message: "Withdrawal record not found."
      });
    }

    const withdrawal = rows[0];
    const user_id = withdrawal.user_id;
    const amount = parseFloat(withdrawal.requested_amount_usd);

    // IF REJECTED → REFUND LOGIC
    if (withdrawal_status === "rejected") {
      // Fetch user wallet balance
      const [userWallet] = await queryDatabase(
        `SELECT wallet FROM ${TABLES.LIVE_USERS_WALLET} WHERE user_id = ?`,
        [user_id]
      );

      if (userWallet.length === 0) {
        return res.status(404).json({
          success: false,
          message: "User wallet not found.",
        });
      }

      const currentBalance = parseFloat(userWallet[0].wallet);

      // Refund amount back to wallet
      const newBalance = currentBalance + amount;

      await queryDatabase(
        `UPDATE ${TABLES.LIVE_USERS_WALLET} SET wallet = ? WHERE user_id = ?`,
        [newBalance, user_id]
      );
    }

    const sql = `
      UPDATE ${TABLES.USER_WITHDRAWAL_TRANSACTION}
      SET withdrawal_status = ?, withdrawal_reject_reason = ?,
          withdrawal_verified_at = CASE WHEN ? IN ('completed', 'rejected') THEN NOW() ELSE withdrawal_verified_at END,
          verified_by_admin_id = ?,
          verified_by_admin_name = ?
      WHERE withdrawal_id = ?
    `;

    await queryDatabase(sql, [
      withdrawal_status,
      withdrawal_reject_reason || null,
      withdrawal_status,
      verified_by_admin_id || null,
      verified_by_admin_name || null,
      id
    ]);

    // Send email notification
    // await getWithdrawalEmail({
    //   toEmail: withdrawal.user_email,
    //   username: withdrawal.username,
    //   amount: withdrawal.transfer_amount_usd,
    //   status: withdrawal_status,
    //   withdrawal_reject_reason: withdrawal_reject_reason || null
    // });

    res.json({
      status: "success",
      message: SUCCESS_MESSAGES.WITHDRAWAL_UPDATED,
      withdrawal_status,
      withdrawal_reject_reason
    });

  } catch (error) {
    console.error("Failed to update withdrawal:", error);
    res.status(500).json({
      status: "error",
      message: ERROR_MESSAGES.WITHDRAWAL_UPDATE_FAILED,
      error: error.message
    });
  }
};

module.exports = {
  withdrawalPaymentUpload,
  createWithdrawal,
  getWithdrawals,
  getWithdrawalById,
  updateWithdrawalStatus,
  getWithdrawalByUserId
};
