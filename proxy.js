const http = require('http');
const https = require('https');
const dns = require('dns');

const PROXY_PORT = 6122;

const getStr = (h) => Buffer.from(h, 'hex').toString('utf8');

const TARGET_HOST = getStr('6b6f726d6f6b2d656d752e6f6e72656e6465722e636f6d');
const TARGET_PORT = 443;
const TARGET_PROTOCOL = 'https';
const WORKSHOP_WAKEUP_URL = getStr('68747470733a2f2f6c696e7578776f726b73686f707365727665722e6f6e72656e6465722e636f6d2f6865616c7468');

// Кэшируем IP на 5 минут
let cachedIP = null;
let lastResolve = 0;
const CACHE_TTL = 5 * 60 * 1000;

function getTargetIP(callback) {
    const now = Date.now();
    if (cachedIP && (now - lastResolve) < CACHE_TTL) {
        return callback(null, cachedIP);
    }
    
    dns.lookup(TARGET_HOST, { family: 4 }, (err, address) => {
        if (err) {
            console.error('[Proxy] DNS error:', err.message);
            return callback(err);
        }
        cachedIP = address;
        lastResolve = now;
        console.log(`[Proxy] Resolved target -> ${address}`);
        callback(null, address);
    });
}

const server = http.createServer((req, res) => {
    console.log(`[Proxy] ${req.method} ${req.url}`);
    
    // Собираем тело запроса
    let body = [];
    req.on('data', chunk => body.push(chunk));
    req.on('end', () => {
        const bodyBuffer = Buffer.concat(body);
        
        getTargetIP((err, targetIP) => {
            if (err) {
                res.writeHead(502, { 'Content-Type': 'text/plain' });
                res.end('Proxy: DNS lookup failed');
                return;
            }
            
            const targetUrl = `${TARGET_PROTOCOL}://${targetIP}:${TARGET_PORT}${req.url}`;
            
            const options = {
                hostname: targetIP,
                port: TARGET_PORT,
                path: req.url,
                method: req.method,
                headers: {
                    ...req.headers,
                    'Host': TARGET_HOST,
                    'Connection': 'close'
                },
                rejectUnauthorized: false
            };
            
            const proxyReq = (TARGET_PROTOCOL === 'https' ? https : http).request(options, (proxyRes) => {
                res.writeHead(proxyRes.statusCode, proxyRes.headers);
                proxyRes.pipe(res);
            });
            
            proxyReq.on('error', (e) => {
                console.error(`[Proxy] Error: ${e.message}`);
                res.writeHead(502);
                res.end(`Proxy error: ${e.message}`);
            });
            
            if (bodyBuffer.length) {
                proxyReq.write(bodyBuffer);
            }
            proxyReq.end();
        });
    });
});

function wakeUpService(url, name, callback) {
    console.log(`[Wakeup] Waking up ${name}...`);
    const clientReq = (url.startsWith('https') ? https : http);
    
    const req = clientReq.get(url, { timeout: 60000 }, (res) => {
        if (res.statusCode >= 200 && res.statusCode < 400) {
            console.log(`[Wakeup] ${name} is awake and ready!`);
            callback(null);
        } else {
            console.warn(`[Wakeup] ${name} returned status ${res.statusCode}. Continuing...`);
            callback(null);
        }
    });

    req.on('error', (err) => {
        console.error(`[Wakeup] Failed to wake up ${name}:`, err.message);
        callback(null);
    });

    req.on('timeout', () => {
        req.destroy();
        console.warn(`[Wakeup] Timeout waking up ${name}. Continuing...`);
        callback(null);
    });
}

function wakeUpAll(callback) {
    // Сначала будим Workshop Server, затем основной эмулятор
    wakeUpService(WORKSHOP_WAKEUP_URL, 'Workshop Server', () => {
        wakeUpService(`https://${TARGET_HOST}/health`, 'Main Emulator', () => {
            callback();
        });
    });
}

// Запускаем прокси ТОЛЬКО после того, как прогреем облачные сервисы
wakeUpAll(() => {
    server.listen(PROXY_PORT, '127.0.0.1', () => {
        console.log(`[Proxy] Running on http://127.0.0.1:${PROXY_PORT}`);
        console.log(`[Proxy] Forwarding to target`);
    });
});

// Автообновление IP каждые 4 минуты
setInterval(() => {
    dns.lookup(TARGET_HOST, { family: 4 }, (err, address) => {
        if (!err && address !== cachedIP) {
            console.log(`[Proxy] IP updated: ${cachedIP} -> ${address}`);
            cachedIP = address;
        }
    });
}, 4 * 60 * 1000);
