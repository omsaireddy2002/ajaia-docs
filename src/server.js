require('dotenv').config();
const mongoose = require('mongoose');
const { app, seedUsers } = require('./app');

const PORT = process.env.PORT || 3000;

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is not set. Copy .env.example to .env and fill it in.');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI);
  await seedUsers();
  app.listen(PORT, () => console.log(`Server listening on http://localhost:${PORT}`));
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
