const express = require('express');
const router = express.Router();

const paymentController = require("../../controllers/paymentMethod/paymentController");

router.post("/create", paymentController.paymentUpload, paymentController.paymentMode);
router.get("/payments", paymentController.getAllpaymentMode);
router.get("/getactive", paymentController.getActivePaymentModes);
router.get("/get", paymentController.getPaymentByParams);
router.get("/:id", paymentController.getPaymentModeById);
router.put("/toggle-is-used/:id",paymentController.toggleIsUsed);

module.exports = router;
