"use strict";

const shared = require("./time");

function formatDateTime(timestamp, timeZone) {
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(new Date(timestamp));
  return formatted.replace(",", " at");
}

module.exports = { ...shared, formatDateTime };
