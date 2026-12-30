const mongoose = require("mongoose");
const config = require("./env");

// Reuse cached connection across warm serverless function invocations
const globalCache = globalThis.__friendzMongo || (globalThis.__friendzMongo = {
    conn: null,
    promise: null,
    transactionsSupported: false,
    lastUri: ""
});

async function connectDB() {
    if (!config.mongoUri) {
        const err = new Error("MONGO_URI environment variable is not configured.");
        err.status = 503;
        err.code = "MONGO_URI_MISSING";
        throw err;
    }

    // If connection URI changed (e.g. test suite switching DB), close previous cleanly
    if (globalCache.conn && globalCache.lastUri && globalCache.lastUri !== config.mongoUri) {
        await mongoose.disconnect().catch(() => {});
        globalCache.conn = null;
        globalCache.promise = null;
    }

    if (globalCache.conn && mongoose.connection.readyState === 1) {
        return globalCache.conn;
    }

    if (mongoose.connection.readyState === 1) {
        globalCache.conn = mongoose.connection;
        globalCache.lastUri = config.mongoUri;
        return globalCache.conn;
    }

    if (!globalCache.promise) {
        mongoose.set("strictQuery", true);
        mongoose.set("bufferCommands", false);
        globalCache.lastUri = config.mongoUri;
        globalCache.promise = mongoose.connect(config.mongoUri, {
            serverSelectionTimeoutMS: 8000,
            socketTimeoutMS: 20000,
            maxPoolSize: config.isServerless ? 5 : 10,
            minPoolSize: 0
        }).then(async m => {
            const conn = m.connection;
            console.log(`[DB] Connected to MongoDB: ${conn.name}`);
            try {
                const hello = await conn.db.admin().command({ hello: 1 });
                globalCache.transactionsSupported = Boolean(hello.setName || hello.msg === "isdbgrid");
            } catch {
                globalCache.transactionsSupported = false;
            }
            globalCache.conn = conn;
            return conn;
        }).catch(err => {
            globalCache.promise = null;
            globalCache.conn = null;
            throw err;
        });
    }

    return globalCache.promise;
}

function supportsTransactions() {
    return Boolean(globalCache.transactionsSupported);
}

function getDbStatus() {
    const states = { 0: "disconnected", 1: "connected", 2: "connecting", 3: "disconnecting" };
    return states[mongoose.connection.readyState] || "unknown";
}

module.exports = { connectDB, supportsTransactions, getDbStatus };
