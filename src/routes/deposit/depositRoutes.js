const express = require("express");
const router = express.Router();
const depositController = require("../../controllers/deposit/depositController");

router.post('/create', depositController.depositPaymentUpload, depositController.createDeposit);
router.get("/list/all", depositController.getAllDepositList);
router.get("/list/:id", depositController.getDepositById);
router.get("/list/user/:id", depositController.getDepositsByUserId);
router.put("/update/:id", depositController.updateDepositByID);

module.exports = router;
