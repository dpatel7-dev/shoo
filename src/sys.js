'use strict';
// The computer's own part of shoo: macOS's tools on a Mac (src/mac.js), Windows' on Windows (src/win.js).
module.exports = process.platform === 'win32' ? require('./win') : require('./mac');
