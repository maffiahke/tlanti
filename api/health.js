const { pingRedis } = require('./_lib.js');

module.exports = (req, res) => {
  pingRedis(process.env).then((r) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(r));
  });
};
