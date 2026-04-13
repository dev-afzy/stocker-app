import mongoose from 'mongoose';

let isConnected = false;

export async function connectDB(): Promise<void> {
  if (isConnected) return;

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('[DB] MONGODB_URI not set — skipping connection');
    return;
  }

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000,
    });
    isConnected = true;
    console.log('[DB] MongoDB connected');

    // Item 5: Log connection target and warn on localhost in production.
    // Redact credentials from the URI before logging.
    try {
      const redacted = uri.replace(/:\/\/[^@]+@/, '://***:***@');
      const hostMatch = redacted.match(/@([^/?]+)/) ?? redacted.match(/mongodb(?:\+srv)?:\/\/([^/?]+)/);
      const host = hostMatch ? hostMatch[1] : 'unknown';
      const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
      const label = isLocal ? 'local' : 'Atlas / remote';
      console.log(`[db] Connected to: ${host} (${label})`);
      if (isLocal && process.env.NODE_ENV === 'production') {
        console.warn(
          '[db] WARNING: MongoDB is pointing to localhost in production mode — data may be lost on restart.'
        );
      }
    } catch {
      // Non-fatal — URI parsing failure must not affect startup
    }
  } catch (err) {
    console.error('[DB] Connection failed:', (err as Error).message);
    isConnected = false;
  }
}

export function getIsConnected(): boolean {
  return isConnected;
}

// Graceful reconnect on disconnect
mongoose.connection.on('disconnected', () => {
  console.warn('[DB] MongoDB disconnected — will retry in 5s');
  isConnected = false;
  setTimeout(() => { connectDB(); }, 5000);
});
