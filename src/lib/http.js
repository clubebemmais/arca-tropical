class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const details = r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    throw new HttpError(400, 'Dados inválidos', details);
  }
  return r.data;
}

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || null;
}

module.exports = { HttpError, parse, round2, clientIp };
