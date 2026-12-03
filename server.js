require('dotenv').config();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';
const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'givehope-private-data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, 'givehope.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS campaigns (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL,
 image_url TEXT NOT NULL, goal_amount INTEGER NOT NULL CHECK(goal_amount > 0),
 is_active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS donations (
 id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id), amount INTEGER NOT NULL CHECK(amount >= 100),
 donor_name TEXT NOT NULL, donor_email TEXT NOT NULL, transfer_reference TEXT, message TEXT,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 admin_note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_donations_status ON donations(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_donations_campaign ON donations(campaign_id, status);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

const initialCampaigns = [
 ['project','Support my project','Project',"I'm raising funds to support an important project. Every contribution, no matter the size, will help me move closer to the goal. Thank you for being part of this journey.",'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=1000&q=85',50000,0],
 ['poor','Support people in need','Poor','A fundraising appeal to support people facing difficult circumstances. Your kindness can help provide practical assistance and make a meaningful difference.','https://images.unsplash.com/photo-1469571486292-0ba58a3f068b?auto=format&fit=crop&w=1000&q=85',60000,1],
 ['bmw','BMW dream fund','BMW','A personal fundraising goal towards a BMW. Contributions are entirely voluntary. Please read the campaign details and give only if you genuinely wish to support this goal.','https://images.unsplash.com/photo-1555215695-3004980ad54e?auto=format&fit=crop&w=1000&q=85',200000000,2],
 ['gift','A special gift','Gift',"I'm raising funds for a special gift. Any support towards this goal is appreciated. Thank you for helping make it possible.",'https://images.unsplash.com/photo-1513883049090-d0b7439799bf?auto=format&fit=crop&w=1000&q=85',100000,3],
 ['christmas','Make Christmas brighter','Christmas',"Let's make this Christmas warmer and brighter. Funds raised will go towards spreading festive joy and supporting people who could use extra kindness during the season.",'https://images.unsplash.com/photo-1512389142860-9c449e58a543?auto=format&fit=crop&w=1000&q=85',500000,4]
];
const insertCampaign = db.prepare('INSERT OR IGNORE INTO campaigns (id,title,category,description,image_url,goal_amount,sort_order) VALUES (?,?,?,?,?,?,?)');
const seed = db.transaction(() => initialCampaigns.forEach(c => insertCampaign.run(...c)));
seed();
const setDefault = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
setDefault.run('bank_name', process.env.BANK_NAME || 'Moniepoint');
setDefault.run('account_number', process.env.ACCOUNT_NUMBER || '8134717670');
setDefault.run('account_name', process.env.ACCOUNT_NAME || 'Ayobamidele Eniola');

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
 console.error('SESSION_SECRET must be set to a random string of at least 32 characters.'); process.exit(1);
}
if (!process.env.ADMIN_PASSWORD_HASH || !process.env.ADMIN_PASSWORD_HASH.startsWith('$2')) {
 console.error('ADMIN_PASSWORD_HASH is missing. Generate it with: npm run admin:hash -- "your-strong-password"'); process.exit(1);
}
if (isProd) app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: { directives: {
 defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
 fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'], imgSrc: ["'self'", 'https://images.unsplash.com', 'data:'],
 connectSrc: ["'self'"], objectSrc: ["'none'"], upgradeInsecureRequests: isProd ? [] : null
}}}));
app.use(express.json({ limit: '20kb' }));
app.use(session({
 store: new SQLiteStore({ db: 'sessions.sqlite', dir: dataDir, table: 'sessions' }),
 name: 'givehope.sid', secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false,
 cookie: { httpOnly: true, secure: isProd, sameSite: 'strict', maxAge: 8 * 60 * 60 * 1000 }
}));
const publicFiles = new Set(['/','/index.html','/styles.css','/app.js','/admin','/admin.html','/admin.css','/admin.js']);
app.use((req,res,next)=>{
 if (req.path === '/admin') req.url = '/admin.html';
 if (!publicFiles.has(req.path)) return next();
 express.static(path.join(__dirname), { index: 'index.html', dotfiles: 'ignore', setHeaders(res,filePath) { if(filePath.endsWith('.html')) res.setHeader('Cache-Control','no-store'); } })(req,res,next);
});
const donationLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many submissions. Please wait and try again.' } });
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many login attempts. Try again later.' } });
const adminOnly = (req,res,next) => req.session?.admin ? next() : res.status(401).json({error:'Admin login required.'});
const csrf = (req,res,next) => {
 if (!req.session.csrfToken || req.get('x-csrf-token') !== req.session.csrfToken) return res.status(403).json({error:'Security token expired. Refresh and try again.'});
 next();
};
const cleanText = (v,max) => typeof v === 'string' ? v.trim().slice(0,max) : '';
const getBank = () => Object.fromEntries(db.prepare("SELECT key,value FROM settings WHERE key IN ('bank_name','account_number','account_name')").all().map(x=>[x.key,x.value]));
const campaignRows = () => db.prepare(`SELECT c.*,
 COALESCE(SUM(CASE WHEN d.status='approved' THEN d.amount ELSE 0 END),0) AS raised_amount,
 COUNT(DISTINCT CASE WHEN d.status='approved' THEN d.id END) AS donor_count
 FROM campaigns c LEFT JOIN donations d ON d.campaign_id=c.id
 WHERE c.is_active=1 GROUP BY c.id ORDER BY c.sort_order`).all();
app.get('/api/health', (req,res)=>res.json({ok:true}));
app.get('/api/public-config', (req,res)=>res.json({bank:getBank()}));
app.get('/api/campaigns', (req,res)=>res.json({campaigns:campaignRows()}));
app.post('/api/donations', donationLimiter, (req,res)=>{
 const campaignId = cleanText(req.body.campaign_id,40);
 const amount = Number(req.body.amount);
 const donorName = cleanText(req.body.donor_name,70);
 const donorEmail = cleanText(req.body.donor_email,254).toLowerCase();
 const transferReference = cleanText(req.body.transfer_reference,120);
 const message = cleanText(req.body.message,240);
 if (!campaignId || !db.prepare('SELECT id FROM campaigns WHERE id=? AND is_active=1').get(campaignId)) return res.status(400).json({error:'Please select a valid fundraiser.'});
 if (!Number.isSafeInteger(amount) || amount < 100 || amount > 1000000000) return res.status(400).json({error:'Enter a valid donation amount (minimum ₦100).'});
 if (donorName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(donorEmail)) return res.status(400).json({error:'Enter a valid name and email address.'});
 if (req.body.transfer_confirmed !== true) return res.status(400).json({error:'Confirm that you have made the bank transfer.'});
 const id = crypto.randomUUID();
 db.prepare(`INSERT INTO donations(id,campaign_id,amount,donor_name,donor_email,transfer_reference,message)
 VALUES(?,?,?,?,?,?,?)`).run(id,campaignId,amount,donorName,donorEmail,transferReference||null,message||null);
 res.status(201).json({ok:true, donation_id:id, message:'Your donation was submitted and is pending bank verification.'});
});
app.get('/api/admin/session', (req,res)=>{
 if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
 res.json({authenticated:!!req.session.admin, csrfToken:req.session.csrfToken, username:req.session.admin?.username || null});
});
app.post('/api/admin/login', loginLimiter, async (req,res)=>{
 const username = cleanText(req.body.username,80);
 const password = typeof req.body.password === 'string' ? req.body.password : '';
 const okUser = username === (process.env.ADMIN_USERNAME || 'admin');
 const okPass = await bcrypt.compare(password, process.env.ADMIN_PASSWORD_HASH);
 if (!okUser || !okPass) return res.status(401).json({error:'Incorrect username or password.'});
 req.session.regenerate(err=>{
  if (err) return res.status(500).json({error:'Could not create admin session.'});
  req.session.admin={username}; req.session.csrfToken=crypto.randomBytes(32).toString('hex');
  req.session.save(e=>e?res.status(500).json({error:'Could not save session.'}):res.json({ok:true,csrfToken:req.session.csrfToken}));
 });
});
app.post('/api/admin/logout', adminOnly, csrf, (req,res)=>req.session.destroy(()=>{res.clearCookie('givehope.sid');res.json({ok:true});}));
app.get('/api/admin/overview', adminOnly, (req,res)=>{
 const counts = db.prepare("SELECT status,COUNT(*) AS count,COALESCE(SUM(amount),0) AS amount FROM donations GROUP BY status").all();
 const approved = db.prepare("SELECT COALESCE(SUM(amount),0) AS amount FROM donations WHERE status='approved'").get().amount;
 res.json({counts,approved_total:approved,campaigns:campaignRows()});
});
app.get('/api/admin/donations', adminOnly, (req,res)=>{
 const status = ['pending','approved','rejected'].includes(req.query.status) ? req.query.status : 'all';
 const rows = db.prepare(`SELECT d.*,c.title AS campaign_title FROM donations d JOIN campaigns c ON c.id=d.campaign_id ${status==='all'?'':'WHERE d.status=?'} ORDER BY d.created_at DESC LIMIT 500`).all(...(status==='all'?[]:[status]));
 res.json({donations:rows});
});
app.patch('/api/admin/donations/:id', adminOnly, csrf, (req,res)=>{
 const status = req.body.status;
 if (!['approved','rejected','pending'].includes(status)) return res.status(400).json({error:'Invalid donation status.'});
 const id=cleanText(req.params.id,50); const note=cleanText(req.body.admin_note,300);
 const result=db.prepare('UPDATE donations SET status=?,admin_note=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?').run(status,note||null,id);
 if (!result.changes) return res.status(404).json({error:'Donation not found.'});
 res.json({ok:true});
});
app.put('/api/admin/bank', adminOnly, csrf, (req,res)=>{
 const bank_name=cleanText(req.body.bank_name,80), account_number=cleanText(req.body.account_number,20), account_name=cleanText(req.body.account_name,100);
 if (!bank_name || !/^\d{10}$/.test(account_number) || !account_name) return res.status(400).json({error:'Enter a bank name, valid 10-digit account number and account name.'});
 const update=db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
 const tx=db.transaction(()=>{update.run('bank_name',bank_name);update.run('account_number',account_number);update.run('account_name',account_name);});tx();
 res.json({ok:true,bank:getBank()});
});
app.put('/api/admin/campaigns/:id', adminOnly, csrf, (req,res)=>{
 const id=cleanText(req.params.id,40), title=cleanText(req.body.title,100), category=cleanText(req.body.category,40), description=cleanText(req.body.description,1000), goal=Number(req.body.goal_amount);
 if (!title || !category || !description || !Number.isSafeInteger(goal) || goal<100) return res.status(400).json({error:'Check the campaign fields and goal amount.'});
 const result=db.prepare('UPDATE campaigns SET title=?,category=?,description=?,goal_amount=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(title,category,description,goal,id);
 if (!result.changes) return res.status(404).json({error:'Campaign not found.'});
 res.json({ok:true});
});
app.use('/api', (req,res)=>res.status(404).json({error:'API endpoint not found.'}));
app.listen(PORT,()=>console.log(`GiveHope running at http://localhost:${PORT}`));
