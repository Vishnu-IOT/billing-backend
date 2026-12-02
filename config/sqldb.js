const { Sequelize } = require("sequelize");
require("dotenv").config();

const sequelize = new Sequelize(
  process.env.MYSQL_DATABASE, // database name
  process.env.MYSQLUSER, // username
  process.env.MYSQL_ROOT_PASSWORD, // password
  {
    host: process.env.MYSQLHOST,
    port: process.env.MYSQLPORT,
    dialect: "mysql",
    timezone: "+05:30", // India timezone

    // pool: {
    //   max: 5,
    //   min: 0,
    //   acquire: 30000,
    //   idle: 10000,
    //   evict: 1000,
    // },

    pool: { max: 5, min: 2, acquire: 30000, idle: 300000, evict: 60000 },

    logging: false,
  },
);

// const { runMigrations } = require("./migrations");

sequelize
  .authenticate()
  .then(async () => {
    console.log("Connected to MySQL Database using Sequelize");
    // Step 1: Run safe column migrations (IF NOT EXISTS - idempotent)
    // await runMigrations(sequelize);
    console.log("Database connection ready.");
  })
  .catch((err) => {
    console.error("Unable to connect to the database:", err);
  });

module.exports = sequelize;
