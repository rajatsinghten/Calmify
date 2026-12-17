const mongoose = require('mongoose');
const User = require('../../models/User');
const { snapshot } = require('./snapshot');

function accountRecord(user) {
  if (!user) return null;
  const { _id, email, role, isActive, suspendedUntil, tokenVersion, refreshTokenHash } = user;
  return snapshot({ _id, email, role, isActive, suspendedUntil, tokenVersion: tokenVersion ?? 0, refreshTokenHash });
}

const accounts = {
  async findSocketAccount(id) {
    return snapshot(await User.findById(id)
      .select('username role profile anonymousId preferences isActive tokenVersion').lean());
  },
  async setPresence(id, online) {
    await User.findByIdAndUpdate(id, { isOnline: online, lastActive: new Date() });
  },
  allocateId: () => new mongoose.Types.ObjectId().toString(),
  async create(id, input, refreshTokenHash) {
    return snapshot(await User.create({ ...input, _id: id, refreshTokenHash }));
  },
  async exists(email, username) {
    return Boolean(await User.exists({ $or: [{ email }, { username }] }));
  },
  async authenticate(email, password) {
    const user = await User.findOne({ email });
    return user && await user.comparePassword(password) ? accountRecord(user) : null;
  },
  async findById(id) {
    return accountRecord(await User.findById(id));
  },
  async publicProfile(id) {
    return snapshot(await User.findById(id));
  },
  async recordLogin(account, refreshTokenHash) {
    const user = await User.findOneAndUpdate({
      _id: account._id,
      isActive: true,
      $and: [
        { $or: [{ suspendedUntil: null }, { suspendedUntil: { $lte: new Date() } }] },
        account.tokenVersion === 0
          ? { $or: [{ tokenVersion: 0 }, { tokenVersion: { $exists: false } }] }
          : { tokenVersion: account.tokenVersion }
      ]
    }, {
      $set: { isOnline: true, lastActive: new Date(), refreshTokenHash }
    }, { new: true });
    return snapshot(user);
  },
  async updateProfile(id, profile, preferences) {
    const user = await User.findById(id);
    if (!user) return null;
    for (const [key, value] of Object.entries(profile)) user.set(`profile.${key}`, value);
    for (const [key, value] of Object.entries(preferences)) user.set(`preferences.${key}`, value);
    await user.save();
    return snapshot(user);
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
