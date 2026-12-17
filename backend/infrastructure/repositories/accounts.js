const User = require('../../models/User');

const accounts = {
  prepare: input => new User(input),
  async exists(email, username) {
    return Boolean(await User.exists({ $or: [{ email }, { username }] }));
  },
  async findByEmail(email) {
    return User.findOne({ email });
  },
  async findById(id) {
    return User.findById(id);
  },
  async revokeTokens(id) {
    await User.updateOne({ _id: id }, {
      $set: { isOnline: false, lastSeen: new Date(), refreshTokenHash: null },
      $inc: { tokenVersion: 1 }
    });
  },
  async rotateRefreshToken(account, previousHash, nextHash) {
    const result = await User.updateOne(
      { _id: account._id, tokenVersion: account.tokenVersion, refreshTokenHash: previousHash },
      { $set: { refreshTokenHash: nextHash } }
    );
    return Boolean(result.modifiedCount);
  }
};

module.exports = { accounts };
