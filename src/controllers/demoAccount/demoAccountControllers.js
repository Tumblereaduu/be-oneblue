const { queryDatabase } = require("../../config/db");
const { TABLES } = require("../../config/tables");
const { ERROR_MESSAGES } = require("../../utils/errors");

const demoAccount = async (req, res) => {
    try {
        const { user_id, balance } = req.body;

        if (!user_id || !balance) {
            return res.status(400).json({
                status: "error",
                message: "MISSING_FIELDS"
            });
        }

        // check if demo account already exists
        const [rows] = await queryDatabase(
            `SELECT wallet FROM ${TABLES.DEMO_USERS_WALLET} WHERE user_id = ?`,
            [user_id]
        );

        if (rows.length > 0) {
            // add to existing balance
            const newBalance = parseFloat(rows[0].wallet) + parseFloat(balance);
            await queryDatabase(
                `UPDATE ${TABLES.DEMO_USERS_WALLET} SET wallet = ? WHERE user_id = ?`,
                [newBalance, user_id]
            );

            return res.status(200).json({
                status: "success",
                message: "Demo account balance updated successfully",
                data: { user_id, balance: newBalance }
            });
        } else {
            // create new demo account
            const result = await queryDatabase(
                `INSERT INTO ${TABLES.DEMO_USERS_WALLET} (user_id, wallet, created_at) VALUES (?, ?, NOW())`,
                [user_id, balance]
            );

            return res.status(200).json({
                status: "success",
                message: "Demo account created successfully",
                data: { id: result.insertId, user_id, balance }
            });
        }
    } catch (error) {
        console.error("Error demo account", error);
        return res.status(500).json({
            status: "error",
            message: "Database error"
        });
    }
};

const getAccountBalance = async (req, res) => {
    try {
        const { user_id } = req.params;
        if (!user_id) {
            return res.status(400).json({
                status: "error",
                message: "MISSING_USER_ID",
            });
        }

        const [rows] = await queryDatabase(`SELECT wallet FROM ${TABLES.DEMO_USERS_WALLET} WHERE user_id = ?`, [user_id]);

        if (rows.length === 0) {
            return res.status(200).json({
                status: "success",
                wallet: 0
            })
        }

        return res.status(200).json({
            status: "success",
            wallet: parseFloat(rows[0].wallet),
        });

    } catch (error) {
        console.error("Error fetching demo account balance:", error);
        return res.status(400).json({
            status: "error",
            error: "Database error"
        })

    }
}

// Account type
const accountType = async(req,res)=>{
    try {
        const {account_type} = req.body;
        const { user_id } = req.params;

        if(!["LIVE","DEMO"].includes(account_type)){
            return res.status(400).json({
                status:"error",
                message:"Invalid account type"
            });
        }
        await queryDatabase(`UPDATE ${TABLES.REGISTER} SET account_type = ? WHERE id = ? `,[account_type,user_id]);
        res.json({
            status:"success",
            message:"Account Changed successfully"
        });
    } catch (error) {
        console.error("Changed account type error",error);
        res.status(500).json({
            status:"error",
            message:"Account type server error"
        });
    }
};

// Trade Open - Update Margin
const onTradeOpen = async (user_id, usedMargin) => {

  // Get wallet balance
  const [user] = await queryDatabase(
    `SELECT wallet FROM ${TABLES.DEMO_USERS_WALLET} WHERE user_id = ?`,
    [user_id]
  );

  const balance = Number(user[0]?.wallet || 0);

  //  Recalculate TOTAL used margin from Orders DB
  const [trades] = await queryDatabase(
    `SELECT SUM (used_margin) as total_used FROM ${TABLES.DEMO_USERS_ORDERS} WHERE user_id = ? AND order_status = 'active'`,
    [user_id]
  );

  const totalUsedMargin = (trades[0]?.total_used || 0);
  
  // after-used-margin = balance - totalUsedMargin
  const afterUsedMargin = balance - totalUsedMargin;

  // Update Wallet table
  await queryDatabase(
    `UPDATE ${TABLES.DEMO_USERS_WALLET} SET used_margin = ?, after_used_margin = ? WHERE user_id = ?`,
    [totalUsedMargin, afterUsedMargin, user_id]
  );

  return { balance, used_margin: totalUsedMargin, after_used_margin: afterUsedMargin };
};

// Trade Close - Update Balance & Margin
const onTradeClose = async (user_id, usedMarginForTrade, pnl) => {  

  const [user] = await queryDatabase(
    `SELECT wallet, used_margin FROM ${TABLES.DEMO_USERS_WALLET} WHERE user_id = ?`,
    [user_id]
  );

  const balance = Number(user[0].wallet);
  const currentUsedMargin = Number(user[0].used_margin);
  const newBalance = balance + Number(pnl);
  const newUsedMargin = currentUsedMargin - Number(usedMarginForTrade);
  const afterUsedMargin = newBalance - newUsedMargin;

  await queryDatabase(
    `UPDATE ${TABLES.DEMO_USERS_WALLET} SET wallet = ?, used_margin = ?, after_used_margin = ? WHERE user_id = ?`,
    [newBalance, newUsedMargin, afterUsedMargin, user_id]
  );
  return { newBalance, newUsedMargin, afterUsedMargin };
};

module.exports = { demoAccount, getAccountBalance, accountType, onTradeOpen, onTradeClose };
