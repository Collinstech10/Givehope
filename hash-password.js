const bcrypt = require('bcryptjs');
const password = process.argv[2];
if (!password || password.length < 12) {
  console.error('Usage: npm run admin:hash -- "a-password-at-least-12-characters"');
  process.exit(1);
}
console.log(bcrypt.hashSync(password, 12));
