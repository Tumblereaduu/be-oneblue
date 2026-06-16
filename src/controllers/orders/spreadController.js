// Spread values for currency pairs (in pips)
// For gold (XAU/USD), the spread is different
const { queryDatabase } = require("../../config/db");
const { TABLES } = require("../../config/tables");

let SPREAD_VALUES = {}; 

async function loadSpreadValuesFromDB() {
  try {
    console.log("Loading spread values from database...");

    const sql = `SELECT symbol, spread, status FROM ${TABLES.ADMIN_SPREAD}`;
    const [rows] = await queryDatabase(sql);

    // console.log("Raw DB rows:", rows);

    const newSpreadValues = {};

    rows.forEach(row => {
      if (row.status === "active") {
        newSpreadValues[row.symbol.toUpperCase()] = parseFloat(row.spread);
      }
    });

    SPREAD_VALUES = newSpreadValues;

    // console.log("SPREAD_VALUES updated:", SPREAD_VALUES);
    // console.log("------------------------------------------------------");

  } catch (err) {
    console.error("Failed to load spread values:", err);
  }
}


function getSpread(symbol) {
  // Normalize symbol format
  const normalizedSymbol = symbol.toUpperCase();
  console.log(`Getting spread for: ${normalizedSymbol}`);
  console.log("Current SPREAD_VALUES:", SPREAD_VALUES);
  return SPREAD_VALUES[normalizedSymbol] || 3; // default to 300 pips if not found
}

// Get spread in decimal (price units)
function getSpreadInPrice(symbol, spreadPips) {
  // For most forex pairs, 1 pip = 0.0001 (for 4 decimal places)
  // For JPY pairs, 1 pip = 0.01 (for 2 decimal places)
  // For XAU/USD, 1 pip = 0.01 (for 2 decimal places)
  
  // xau/usd also
  // const jpyPairs = ['USD/JPY', 'EUR/JPY', 'GBP/JPY'];
  // const isJpy = jpyPairs.includes(symbol) || symbol === 'XAU/USD';
  
  // const pipValue = isJpy ? 0.01 : 0.0001;
  // return spreadPips * pipValue;

  // xauusd
  const jpyPairs = ['USD/JPY', 'EUR/JPY', 'GBP/JPY', 'AUD/JPY', 'NZD/JPY', 'CAD/JPY', 'CHF/JPY']; // !JPY pairs
  const rawSymbol = symbol.toUpperCase().replace("/", ""); // ! ADD '/' To the B_PAIR
  const B_PAIR = ['US30USD', "BTCUSD", "ETHUSD"]; // !BINANCE PAIRS
  const isJpy = jpyPairs.includes(symbol) || symbol === 'XAU/USD' || symbol === 'XPD/USD' || symbol === 'XAG/USD' || symbol === 'XCU/USD'  // !Gold, Silver, Copper and paladium
  
  const pipValue = isJpy ? 0.01 : B_PAIR.includes(rawSymbol) ? 1 : 0.0001;
  const spreadInPrice = spreadPips * pipValue;

  // Round to the correct precision (e.g. 5 decimals for forex)
  return parseFloat(spreadInPrice.toFixed(5));
}

const createSymbol = async (req, res) => {
  try {
    const { symbol, spread, ib_commission_percentage, category } = req.body;

    if (!symbol || !spread || !Array.isArray(category) || !ib_commission_percentage || category.length === 0) {
      return res.status(400).json({ message: "All fields required!" });
    }

    const normalizedSymbol = symbol.toUpperCase();

    const checkSql = `SELECT id FROM ${TABLES.ADMIN_SPREAD} WHERE UPPER(symbol) = ?`;
    const [existing] = await queryDatabase(checkSql,[normalizedSymbol]);
 
    if(existing.length>0){
      return res.status(400).json({
        message:"This pair is already exists"
      })
    }

    const sql = `
      INSERT INTO ${TABLES.ADMIN_SPREAD}
      (symbol, spread, ib_commission_percentage, category, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, NOW(), NOW())
    `;

    await queryDatabase(sql, [symbol, spread, ib_commission_percentage, JSON.stringify(category), "active"]);

    return res.status(200).json({ message: "Spread added successfully" });

  } catch (error) {
    console.error("Error while inserting spread", error);
    return res.status(500).json({ message: "Spread Server Error" });
  }
};

const ViewSymbol = async (req, res) => {
  try {
    const sql = `SELECT * FROM ${TABLES.ADMIN_SPREAD} ORDER BY created_at DESC`;
    const spreads = await queryDatabase(sql);

    return res.status(200).json({
      message: "Spread fetched successfully",
      data: spreads
    });

  } catch (error) {
    console.error("Error while fetching", error);
    return res.status(500).json({
      message: "View Server Error"
    })
  }
}

const ViewSymbolById = async (req, res) => {
  try {
    const { id } = req.params;

    const sql = `SELECT * FROM ${TABLES.ADMIN_SPREAD} WHERE id = ?`;
    const data = await queryDatabase(sql, [id]);

    if (!data.length) {
      return res.status(404).json({
        message: "Spread not found"
      });
    }

    res.status(200).json({
      message: "success",
      data: data[0],
    })

  } catch (error) {
    console.log(error);
    return res.status(500).json({
      message: "viewsymbol server error"
    })
  }
}

const updateSymbol = async (req, res) => {
  try {
    const { symbol, spread, ibCommission, status, category } = req.body;
    const { id } = req.params;

    const sql = `UPDATE ${TABLES.ADMIN_SPREAD} SET symbol = ?, spread = ?, ib_commission_percentage = ?, status = ?, category = ?, updated_at = NOW() WHERE id = ?`;
    await queryDatabase(sql, [symbol, spread, parseFloat(ibCommission) || 0, status, JSON.stringify(category), id]);
    res.json({ message: "Spread updated successfully" });

  } catch (error) {
    res.status(500).json({
      message: "Update Error", error
    })
  }
}

module.exports = {
  SPREAD_VALUES,
  loadSpreadValuesFromDB,
  getSpread,
  getSpreadInPrice,
  createSymbol,
  ViewSymbol,
  ViewSymbolById,
  updateSymbol
};

