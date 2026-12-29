const logger = require('./logger');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const wrap = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

/** Validates part of a request against a Joi schema and returns the cleaned value. */
function check(schema, value) {
  const result = schema.validate(value ?? {}, { abortEarly: false, stripUnknown: true });
  if (result.error) throw new HttpError(400, result.error.details.map((d) => d.message.replace(/"/g, '')).join('. '));
  return result.value;
}

// Express recognises error handlers by their four arguments.
// eslint-disable-next-line no-unused-vars
function errorHandler(error, req, res, next) {
  const status = error.status || 500;
  if (status >= 500) logger.error(error);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server' : error.message });
}

module.exports = { HttpError, wrap, check, errorHandler };
