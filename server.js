require("dotenv").config();

const express = require("express");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cors = require("cors");
const helmet = require("helmet");

const app = express();
const PORT = Number(process.env.PORT) || 3000;

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error("JWT_SECRET نامعتبر است. فایل .env را بررسی کنید.");
}

const db = new Database("shayli.db");

db.pragma("foreign_keys = ON");
db.pragma("journal_mode = WAL");

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "100kb" }));
app.use(express.static("public"));
// =====================================
// DATABASE
// =====================================

db.exec(`
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    price REAL NOT NULL DEFAULT 0,
    image TEXT DEFAULT '',
    stock INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS carts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE,
    FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS cart_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cart_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    UNIQUE(cart_id, product_id),
    FOREIGN KEY(cart_id) REFERENCES carts(id) ON DELETE CASCADE,
    FOREIGN KEY(product_id) REFERENCES products(id)
);

CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    total REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    price REAL NOT NULL,
    FOREIGN KEY(order_id) REFERENCES orders(id),
    FOREIGN KEY(product_id) REFERENCES products(id)
);
`);

// =====================================
// AUTHENTICATION
// =====================================

function authenticate(req, res, next) {
    const header = req.headers.authorization;

    if (!header || !header.startsWith("Bearer ")) {
        return res.status(401).json({
            success: false,
            message: "ابتدا وارد حساب کاربری شوید."
        });
    }

    try {
        const token = header.split(" ")[1];

        req.user = jwt.verify(
            token,
            process.env.JWT_SECRET
        );

        next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: "توکن نامعتبر یا منقضی شده است."
        });
    }
}

function adminOnly(req, res, next) {
    if (req.user.role !== "admin") {
        return res.status(403).json({
            success: false,
            message: "دسترسی غیرمجاز است."
        });
    }

    next();
}

function getUserCart(userId) {
    return db.prepare(`
        SELECT id FROM carts WHERE user_id = ?
    `).get(userId);
}

// =====================================
// HEALTH CHECK
// =====================================

app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        message: "Shayli server is running!"
    });
});

// =====================================
// REGISTER
// =====================================

app.post("/api/auth/register", async (req, res) => {
    try {
        const { name, email, password } = req.body;

        if (
            typeof name !== "string" ||
            typeof email !== "string" ||
            typeof password !== "string"
        ) {
            return res.status(400).json({
                message: "اطلاعات واردشده معتبر نیست."
            });
        }

        const cleanName = name.trim();
        const cleanEmail = email.trim().toLowerCase();

        if (cleanName.length < 2 || cleanName.length > 80) {
            return res.status(400).json({
                message: "نام باید بین ۲ تا ۸۰ کاراکتر باشد."
            });
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({
                message: "ایمیل معتبر نیست."
            });
        }

        if (password.length < 8 || password.length > 72) {
            return res.status(400).json({
                message: "رمز عبور باید بین ۸ تا ۷۲ کاراکتر باشد."
            });
        }

        const existingUser = db.prepare(`
            SELECT id FROM users WHERE email = ?
        `).get(cleanEmail);

        if (existingUser) {
            return res.status(409).json({
                message: "این ایمیل قبلاً ثبت شده است."
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const createUser = db.transaction(() => {
            const result = db.prepare(`
                INSERT INTO users (name, email, password)
                VALUES (?, ?, ?)
            `).run(cleanName, cleanEmail, hashedPassword);

            db.prepare(`
                INSERT INTO carts (user_id)
                VALUES (?)
            `).run(result.lastInsertRowid);

            return result.lastInsertRowid;
        });

        const userId = createUser();

        res.status(201).json({
            success: true,
            message: "حساب کاربری با موفقیت ساخته شد.",
            userId
        });

    } catch (error) {
        console.error("REGISTER ERROR:", error);

        res.status(500).json({
            message: "خطا در ثبت‌نام."
        });
    }
});

// =====================================
// LOGIN
// =====================================

app.post("/api/auth/login", async (req, res) => {
    try {
        const { email, password } = req.body;

        if (
            typeof email !== "string" ||
            typeof password !== "string"
        ) {
            return res.status(400).json({
                message: "ایمیل و رمز عبور را وارد کنید."
            });
        }

        const user = db.prepare(`
            SELECT * FROM users WHERE email = ?
        `).get(email.trim().toLowerCase());

        if (!user || !(await bcrypt.compare(password, user.password))) {
            return res.status(401).json({
                message: "ایمیل یا رمز عبور اشتباه است."
            });
        }

        const token = jwt.sign(
            {
                id: user.id,
                role: user.role
            },
            process.env.JWT_SECRET,
            {
                expiresIn: "7d"
            }
        );

        res.json({
            success: true,
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role
            }
        });

    } catch (error) {
        console.error("LOGIN ERROR:", error);

        res.status(500).json({
            message: "خطا در ورود."
        });
    }
});

// =====================================
// CURRENT USER
// =====================================

app.get("/api/auth/me", authenticate, (req, res) => {
    const user = db.prepare(`
        SELECT id, name, email, role
        FROM users
        WHERE id = ?
    `).get(req.user.id);

    if (!user) {
        return res.status(404).json({
            message: "کاربر پیدا نشد."
        });
    }

    res.json(user);
});

// =====================================
// PRODUCTS
// =====================================

app.get("/api/products", (req, res) => {
    const products = db.prepare(`
        SELECT *
        FROM products
        ORDER BY id DESC
    `).all();

    res.json(products);
});

app.get("/api/products/:id", (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id < 1) {
        return res.status(400).json({
            message: "شناسه محصول نامعتبر است."
        });
    }

    const product = db.prepare(`
        SELECT * FROM products WHERE id = ?
    `).get(id);

    if (!product) {
        return res.status(404).json({
            message: "محصول پیدا نشد."
        });
    }

    res.json(product);
});

// =====================================
// ADMIN: ADD PRODUCT
// =====================================

app.post(
    "/api/admin/products",
    authenticate,
    adminOnly,
    (req, res) => {
        const {
            name,
            description,
            price,
            image,
            stock
        } = req.body;

        if (
            typeof name !== "string" ||
            !name.trim() ||
            !Number.isFinite(Number(price)) ||
            Number(price) < 0 ||
            !Number.isInteger(Number(stock)) ||
            Number(stock) < 0
        ) {
            return res.status(400).json({
                message: "اطلاعات محصول نامعتبر است."
            });
        }

        const result = db.prepare(`
            INSERT INTO products
            (name, description, price, image, stock)
            VALUES (?, ?, ?, ?, ?)
        `).run(
            name.trim(),
            typeof description === "string" ? description : "",
            Number(price),
            typeof image === "string" ? image : "",
            Number(stock)
        );

        res.status(201).json({
            success: true,
            productId: result.lastInsertRowid,
            message: "محصول اضافه شد."
        });
    }
);

// =====================================
// ADMIN: DELETE PRODUCT
// =====================================

app.delete(
    "/api/admin/products/:id",
    authenticate,
    adminOnly,
    (req, res) => {
        const id = Number(req.params.id);

        if (!Number.isInteger(id) || id < 1) {
            return res.status(400).json({
                message: "شناسه محصول نامعتبر است."
            });
        }

        try {
            const result = db.prepare(`
                DELETE FROM products WHERE id = ?
            `).run(id);

            if (!result.changes) {
                return res.status(404).json({
                    message: "محصول پیدا نشد."
                });
            }

            res.json({
                success: true,
                message: "محصول حذف شد."
            });

        } catch (error) {
            res.status(400).json({
                message: "این محصول در سفارش‌های قبلی استفاده شده و قابل حذف نیست."
            });
        }
    }
);

// =====================================
// CART: GET
// =====================================

app.get("/api/cart", authenticate, (req, res) => {
    const cart = getUserCart(req.user.id);

    if (!cart) {
        return res.json([]);
    }

    const items = db.prepare(`
        SELECT
            p.id AS productId,
            p.name,
            p.price,
            p.image,
            p.stock,
            ci.quantity,
            p.price * ci.quantity AS subtotal
        FROM cart_items ci
        JOIN products p ON p.id = ci.product_id
        WHERE ci.cart_id = ?
    `).all(cart.id);

    res.json(items);
});

// =====================================
// CART: ADD
// =====================================

app.post("/api/cart", authenticate, (req, res) => {
    const productId = Number(req.body.productId);
    const quantity = Number(req.body.quantity || 1);

    if (
        !Number.isInteger(productId) ||
        productId < 1 ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 99
    ) {
        return res.status(400).json({
            message: "اطلاعات نامعتبر است."
        });
    }

    const product = db.prepare(`
        SELECT * FROM products WHERE id = ?
    `).get(productId);

    if (!product) {
        return res.status(404).json({
            message: "محصول پیدا نشد."
        });
    }

    const cart = getUserCart(req.user.id);

    if (!cart) {
        return res.status(400).json({
            message: "سبد خرید پیدا نشد."
        });
    }

    const existing = db.prepare(`
        SELECT quantity
        FROM cart_items
        WHERE cart_id = ? AND product_id = ?
    `).get(cart.id, productId);

    const newQuantity = (existing ? existing.quantity : 0) + quantity;

    if (newQuantity > product.stock || newQuantity > 99) {
        return res.status(400).json({
            message: "موجودی محصول کافی نیست."
        });
    }

    db.prepare(`
        INSERT INTO cart_items (cart_id, product_id, quantity)
        VALUES (?, ?, ?)
        ON CONFLICT(cart_id, product_id)
        DO UPDATE SET quantity = excluded.quantity
    `).run(cart.id, productId, newQuantity);

    res.json({
        success: true,
        message: "محصول به سبد خرید اضافه شد."
    });
});

// =====================================
// CART: UPDATE
// =====================================

app.put("/api/cart/:productId", authenticate, (req, res) => {
    const productId = Number(req.params.productId);
    const quantity = Number(req.body.quantity);

    if (
        !Number.isInteger(productId) ||
        productId < 1 ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 99
    ) {
        return res.status(400).json({
            message: "تعداد یا شناسه نامعتبر است."
        });
    }

    const product = db.prepare(`
        SELECT stock FROM products WHERE id = ?
    `).get(productId);

    if (!product || quantity > product.stock) {
        return res.status(400).json({
            message: "موجودی کافی نیست."
        });
    }

    const result = db.prepare(`
        UPDATE cart_items
        SET quantity = ?
        WHERE product_id = ?
        AND cart_id = (
            SELECT id FROM carts WHERE user_id = ?
        )
    `).run(quantity, productId, req.user.id);

    if (!result.changes) {
        return res.status(404).json({
            message: "محصول در سبد خرید نیست."
        });
    }

    res.json({
        success: true,
        message: "تعداد محصول تغییر کرد."
    });
});

// =====================================
// CART: REMOVE
// =====================================

app.delete("/api/cart/:productId", authenticate, (req, res) => {
    const productId = Number(req.params.productId);

    if (!Number.isInteger(productId) || productId < 1) {
        return res.status(400).json({
            message: "شناسه محصول نامعتبر است."
        });
    }

    const result = db.prepare(`
        DELETE FROM cart_items
        WHERE product_id = ?
        AND cart_id = (
            SELECT id FROM carts WHERE user_id = ?
        )
    `).run(productId, req.user.id);

    if (!result.changes) {
        return res.status(404).json({
            message: "محصول در سبد خرید نیست."
        });
    }

    res.json({
        success: true,
        message: "محصول از سبد خرید حذف شد."
    });
});

// =====================================
// ORDERS: CREATE
// =====================================

app.post("/api/orders", authenticate, (req, res) => {
    try {
        const createOrder = db.transaction(() => {
            const cart = getUserCart(req.user.id);

            if (!cart) {
                throw new Error("سبد خرید پیدا نشد.");
            }

            const items = db.prepare(`
                SELECT
                    p.id,
                    p.price,
                    p.stock,
                    ci.quantity
                FROM cart_items ci
                JOIN products p ON p.id = ci.product_id
                WHERE ci.cart_id = ?
            `).all(cart.id);

            if (!items.length) {
                throw new Error("سبد خرید خالی است.");
            }

            let total = 0;

            for (const item of items) {
                if (item.quantity > item.stock) {
                    throw new Error("موجودی یکی از محصولات کافی نیست.");
                }

                total += item.price * item.quantity;
            }

            const order = db.prepare(`
                INSERT INTO orders (user_id, total)
                VALUES (?, ?)
            `).run(req.user.id, total);

            for (const item of items) {
                db.prepare(`
                    INSERT INTO order_items
                    (order_id, product_id, quantity, price)
                    VALUES (?, ?, ?, ?)
                `).run(
                    order.lastInsertRowid,
                    item.id,
                    item.quantity,
                    item.price
                );

                db.prepare(`
                    UPDATE products
                    SET stock = stock - ?
                    WHERE id = ?
                `).run(item.quantity, item.id);
            }

            db.prepare(`
                DELETE FROM cart_items
                WHERE cart_id = ?
            `).run(cart.id);

            return {
                orderId: order.lastInsertRowid,
                total
            };
        });

        const result = createOrder();

        res.status(201).json({
            success: true,
            orderId: result.orderId,
            total: result.total,
            message: "سفارش با موفقیت ثبت شد."
        });

    } catch (error) {
        res.status(400).json({
            success: false,
            message: error.message
        });
    }
});

// =====================================
// ORDERS: USER ORDERS
// =====================================

app.get("/api/orders", authenticate, (req, res) => {
    const orders = db.prepare(`
        SELECT *
        FROM orders
        WHERE user_id = ?
        ORDER BY id DESC
    `).all(req.user.id);

    res.json(orders);
});

// =====================================
// ORDER DETAILS
// =====================================

app.get("/api/orders/:id", authenticate, (req, res) => {
    const orderId = Number(req.params.id);

    if (!Number.isInteger(orderId) || orderId < 1) {
        return res.status(400).json({
            message: "شناسه سفارش نامعتبر است."
        });
    }

    const order = db.prepare(`
        SELECT *
        FROM orders
        WHERE id = ? AND user_id = ?
    `).get(orderId, req.user.id);

    if (!order) {
        return res.status(404).json({
            message: "سفارش پیدا نشد."
        });
    }

    const items = db.prepare(`
        SELECT
            order_items.*,
            products.name,
            products.image
        FROM order_items
        JOIN products ON products.id = order_items.product_id
        WHERE order_items.order_id = ?
    `).all(orderId);

    res.json({
        order,
        items
    });
});

// =====================================
// ADMIN: ALL ORDERS
// =====================================

app.get(
    "/api/admin/orders",
    authenticate,
    adminOnly,
    (req, res) => {
        const orders = db.prepare(`
            SELECT
                orders.*,
                users.name,
                users.email
            FROM orders
            JOIN users ON users.id = orders.user_id
            ORDER BY orders.id DESC
        `).all();

        res.json(orders);
    }
);

// =====================================
// ADMIN: CHANGE ORDER STATUS
// =====================================

app.put(
    "/api/admin/orders/:id/status",
    authenticate,
    adminOnly,
    (req, res) => {
        const orderId = Number(req.params.id);
        const { status } = req.body;

        const allowedStatuses = [
            "pending",
            "paid",
            "processing",
            "shipped",
            "completed",
            "cancelled"
        ];

        if (
            !Number.isInteger(orderId) ||
            orderId < 1 ||
            !allowedStatuses.includes(status)
        ) {
            return res.status(400).json({
                message: "اطلاعات وضعیت سفارش نامعتبر است."
            });
        }

        const result = db.prepare(`
            UPDATE orders
            SET status = ?
            WHERE id = ?
        `).run(status, orderId);

        if (!result.changes) {
            return res.status(404).json({
                message: "سفارش پیدا نشد."
            });
        }

        res.json({
            success: true,
            message: "وضعیت سفارش تغییر کرد."
        });
    }
);

// =====================================
// 404
// =====================================

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "مسیر موردنظر پیدا نشد."
    });
});

// =====================================
// ERROR HANDLER
// =====================================

app.use((err, req, res, next) => {
    console.error("SERVER ERROR:", err);

    res.status(500).json({
        success: false,
        message: "خطای داخلی سرور."
    });
});

// =====================================
// START SERVER
// =====================================

const server = app.listen(PORT, () => {
    console.log("================================");
    console.log("SHAYLI BACKEND STARTED");
    console.log(`http://localhost:${PORT}`);
    console.log("================================");
});

process.on("SIGINT", () => {
    server.close(() => {
        db.close();
        process.exit(0);
    });
});