export const json =
  (fn, status = 200) =>
  async (req, res) =>
    res.status(status).json(await fn(req));
