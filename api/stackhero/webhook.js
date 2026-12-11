const { handleApi } = require('../_lib.js');
module.exports = (req, res) => handleApi(req, res, new URL(req.url, 'http://' + (req.headers.host || 'localhost')));
