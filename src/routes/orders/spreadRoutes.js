const express = require('express');
const router = express.Router();
const spreadController = require("../../controllers/orders/spreadController");

router.get("/getspread",spreadController.ViewSymbol);
router.get("/getspread/:id",spreadController.ViewSymbolById);
router.post("/addspread",spreadController.createSymbol);
router.put("/updateSpread/:id",spreadController.updateSymbol);

module.exports = router;
