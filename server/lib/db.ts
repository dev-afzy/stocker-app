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
