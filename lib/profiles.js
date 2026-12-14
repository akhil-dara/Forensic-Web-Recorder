const fs = require('node:fs');
const path = require('node:path');

function loadProfiles(baseDir) {
  const file = path.join(baseDir, 'profiles.json');
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!parsed || !Array.isArray(parsed.profiles)) throw new Error('profiles.json must contain profiles[]');
  return parsed.profiles.map(validateProfile);
}

function validateProfile(profile) {
  if (!profile.id || !profile.label) throw new Error('Profile requires id and label');
  if (!profile.viewport || !Number.isFinite(profile.viewport.width) || !Number.isFinite(profile.viewport.height)) {
    throw new Error(`Profile ${profile.id} has invalid viewport`);
  }
  return {
    id: String(profile.id),
    label: String(profile.label),
    userAgent: String(profile.userAgent || ''),
    platform: String(profile.platform || 'Custom'),
    ...(profile.navigatorPlatform ? { navigatorPlatform: String(profile.navigatorPlatform) } : {}),
    locale: String(profile.locale || 'en-US'),
    timezone: String(profile.timezone || 'UTC'),
    viewport: {
      width: Number(profile.viewport.width),
      height: Number(profile.viewport.height),
      deviceScaleFactor: Number(profile.viewport.deviceScaleFactor || 1),
      mobile: Boolean(profile.viewport.mobile),
      touch: Boolean(profile.viewport.touch)
    }
  };
}

module.exports = { loadProfiles, validateProfile };
