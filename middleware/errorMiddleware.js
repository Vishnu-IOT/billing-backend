const errorHandler = (err, req, res, next) => {
  const statusCode = res.statusCode === 200 ? 500 : res.statusCode;
  const isProduction = process.env.NODE_ENV === 'production';
  const isServerError = statusCode >= 500 && statusCode < 600;
  console.error(err);
  res.status(statusCode);
  res.json({
    message: isProduction && isServerError ? 'Internal server error' : err.message,
    stack: isProduction ? null : err.stack,
  });
};

module.exports = { errorHandler };
