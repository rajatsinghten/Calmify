// Convert BSON IDs, dates, and nested documents to their JSON representation.
function snapshot(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

module.exports = { snapshot };
