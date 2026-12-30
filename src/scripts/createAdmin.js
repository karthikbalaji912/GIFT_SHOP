const bcrypt = require("bcryptjs");
const readline = require("readline");
const { connectDB } = require("../config/db");
const { User } = require("../models");
const { isValidEmail, validatePassword } = require("../utils/validators");

function ask(rl, promptText) {
    return new Promise(resolve => rl.question(promptText, resolve));
}

async function main() {
    await connectDB();

    let name = process.env.ADMIN_NAME || "";
    let email = process.env.ADMIN_EMAIL || "";
    let password = process.env.ADMIN_PASSWORD || "";

    // Also allow CLI flags --name=... --email=... --password=...
    for (const arg of process.argv.slice(2)) {
        if (arg.startsWith("--name=")) name = arg.slice(7);
        if (arg.startsWith("--email=")) email = arg.slice(8);
        if (arg.startsWith("--password=")) password = arg.slice(11);
    }

    if (!name || !email || !password) {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        if (!name) name = (await ask(rl, "Admin Full Name: ")).trim();
        if (!email) email = (await ask(rl, "Admin Email: ")).trim();
        if (!password) password = (await ask(rl, "Admin Password (min 8 chars, letters + numbers): ")).trim();
        rl.close();
    }

    if (!name || !isValidEmail(email)) {
        console.error("Invalid name or email address.");
        process.exit(1);
    }
    const pwErr = validatePassword(password);
    if (pwErr) {
        console.error(pwErr);
        process.exit(1);
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const normalizedEmail = email.toLowerCase().trim();

    let user = await User.findOne({ email: normalizedEmail });
    if (user) {
        user.name = name;
        user.role = "admin";
        user.isActive = true;
        user.passwordHash = passwordHash;
        await user.save();
        console.log(`[ADMIN] Updated existing account to admin: ${normalizedEmail}`);
    } else {
        user = await User.create({
            name,
            email: normalizedEmail,
            passwordHash,
            role: "admin",
            isActive: true
        });
        console.log(`[ADMIN] Created admin account: ${normalizedEmail}`);
    }
    process.exit(0);
}

main().catch(err => {
    console.error("[ADMIN] Error:", err);
    process.exit(1);
});
