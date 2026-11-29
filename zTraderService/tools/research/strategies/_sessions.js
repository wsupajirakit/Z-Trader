'use strict';
// Cash sessions of the index CFDs (local exchange time): open, close, and the "5 minutes before the
// close" decision time used by the daily rules.
const hm = (h, m = 0) => h * 60 + m;
const US = { zone: 'America/New_York', open: hm(9, 30), close: hm(16) };
module.exports = {
    US500: US, USTEC: US, US30: US, US2000: US,
    DE40: { zone: 'Europe/Berlin', open: hm(9), close: hm(17, 30) },
    UK100: { zone: 'Europe/London', open: hm(8), close: hm(16, 30) },
    JP225: { zone: 'Asia/Tokyo', open: hm(9), close: hm(15) },
    AUS200: { zone: 'Australia/Sydney', open: hm(10), close: hm(16) },
    HK50: { zone: 'Asia/Hong_Kong', open: hm(9, 30), close: hm(16) },
};
