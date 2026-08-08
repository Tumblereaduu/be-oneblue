const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const path = require('path');
const http = require("http");
const { Server } = require("socket.io");
const useragent = require('useragent');


const app = express();
app.use('/public', express.static(path.join(__dirname, 'public')));

// Allow all origins (development only)
app.use(cors({ origin: "http://localhost:5173" }));
app.use(express.json());
app.set("trust proxy", true);

// IMP, Dont remove this
app.use(express.urlencoded({ extended: true }));

// -------------------------------------------------------------

// 1forge Connection
const init1ForgeSocketConn = require('./src/sockets/1forge.socket');
const forgeRoutes = require('./src/routes/1forge/1forgeRoutes');
app.use('/api/currency/forge', forgeRoutes);

const server = http.createServer(app);
// const io = new Server(server, { cors: { origin: "*" } });

const io = new Server(server, {
    cors: { origin: "http://localhost:5173/", methods: ["GET", "POST"] }
});

// 1ForgeScoket API

// const API_KEY = '2a9XXAiiuiC6nxMeJ1bn88qmlj7nISWE';

// FCS API 

 const API_KEY = "ZxeXcXmXlHpoSn61NUhh5HBtuWTvz6P";


// frontend client connects
io.on("connection", (socket) => {
  console.log("Frontend connected:", socket.id);

  // // Send sample price data every 2 seconds
  // setInterval(() => {
  //   socket.emit("forex_update", {
  //     symbol: "EUR/USD",
  //     price: (1.05 + Math.random() * 0.01).toFixed(5),
  //     bid: (1.05 + Math.random() * 0.005).toFixed(5),
  //     ask: (1.055 + Math.random() * 0.005).toFixed(5),
  //     timestamp: new Date().toISOString(),
  //   });
  // }, 2000);

  socket.on("disconnect", () => {
    console.log("Frontend disconnected:", socket.id);
  });
});

// For triggering pending orders
const { processPendingLimitOrders, processTpSlForActiveOrders, processPnLTpSlForActiveOrders } = require('./src/controllers/orders/orderController');
setInterval(processPendingLimitOrders, 2000);
setInterval(processTpSlForActiveOrders, 2000);
setInterval(processPnLTpSlForActiveOrders, 2000);

const { demoProcessPendingLimitOrders, demoProcessTpSlForActiveOrders, demoProcessPnLTpSlForActiveOrders } = require('./src/controllers/orders/demoOrderController');
setInterval(demoProcessPendingLimitOrders, 2000);
setInterval(demoProcessTpSlForActiveOrders, 2000);
setInterval(demoProcessPnLTpSlForActiveOrders, 2000);

// -------------------------------------------------------------

// Routes
const demoRoutes = require('./src/routes/demo/demoRoutes');
const authRoutes = require('./src/routes/auth/authRoutes');

// const oandaRoutes = require('./src/routes/oanda/oandaRoutes');

const orderRoutes = require("./src/routes/orders/ordersRoutes");
const demoOrderRoutes = require("./src/routes/orders/demoOrderRoutes");
const liveAdminRoutes = require("./src/routes/orders/liveAdminRoutes");

const depositRoutes = require("./src/routes/deposit/depositRoutes");
const withdrawalRoutes = require("./src/routes/withdrawal/withdrawalRoutes");
const supportTicketRoutes = require("./src/routes/support/supportTicketRoutes");
const kycRoutes = require("./src/routes/kyc/kycRoutes");
const walletRoutes = require("./src/routes/wallet/walletRoutes");
const demoAccountRoutes = require("./src/routes/demoAccount/demoAccountRoute")
const demofavouritesRoutes =require("./src/routes/favourites/demoFavouritesRoutes")
const favouritesRoutes = require("./src/routes/favourites/favouritesRoutes");
const adminRoutes = require("./src/routes/admin/adminRoutes");
const setValues = require("./src/routes/setValues/setRoutes");
const paymentRoutes = require("./src/routes/payment/paymentRoutes");
const admindashboard = require("./src/routes/admindashboard/admindashboardRoutes");
const bannerRoutes = require("./src/routes/banner/bannerRoutes");
const spreadRoutes = require("./src/routes/orders/spreadRoutes");
const adminEmailRoutes = require("./src/routes/emailphone/emailPhoneRoutes");
const ibRoutes = require("./src/routes/ib/ibRoutes");
const ibkycRoutes = require("./src/routes/ibkyc/ibkycRoutes");
const { loadSpreadValuesFromDB } = require("./src/controllers/orders/spreadController");
const accountDeleteRoutes = require("./src/routes/accountdelete/accountDeleteRoutes");


app.use('/', demoRoutes);
app.use('/api/auth', authRoutes);

// app.use('/api/admin/', oandaRoutes);
app.use('/api/order', orderRoutes);
app.use('/api/demo/order',demoOrderRoutes);
app.use('/api/spread',spreadRoutes);
app.use('/api/deposit', depositRoutes);
app.use('/api/withdrawal', withdrawalRoutes);
app.use('/api/support', supportTicketRoutes);
app.use('/api/kyc', kycRoutes);
app.use('/api/demoaccount', demoAccountRoutes);
app.use('/api/accountdelete', accountDeleteRoutes);

//Admin
app.use('/api/wallet', walletRoutes);
app.use("/api/demofavourites",demofavouritesRoutes);
app.use('/api/favourites', favouritesRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/values', setValues);
app.use('/api/payment', paymentRoutes);
app.use('/api/admindash', admindashboard);
app.use('/api/adminorder',liveAdminRoutes);
app.use('/api/banner',bannerRoutes);
app.use('/api/contact',adminEmailRoutes);
app.use('/api/ib',ibRoutes);
app.use('/api/ib/kyc',ibkycRoutes);

// ─── Insights Admin Auth ───
// const insightsAdminRoutes = require('./routes/insights/insightsAdminRoutes');
// app.use('/api/insights-admin', insightsAdminRoutes);

// // ─── Insights (Signals & News) ───
// const insightsRoutes = require('./routes/insights/insightsRoutes');
// app.use('/api/insights', insightsRoutes);


init1ForgeSocketConn(io, API_KEY);
loadSpreadValuesFromDB();


module.exports = { app, server };
