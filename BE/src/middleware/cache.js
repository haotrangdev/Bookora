export const cachePublic = (seconds) => (req, res, next) => {
  if (req.method === 'GET') res.set('Cache-Control', `public, max-age=${seconds}`);
  next();
};
