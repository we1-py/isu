require('dotenv').config();
const express=require('express');
const mqtt=require('mqtt');
const {Pool}=require('pg');
const crypto=require('crypto');
const app=express();app.use(express.json({limit:'8kb'}));
const required=['DASHBOARD_PASSWORD','MQTT_URL','MQTT_TEMP_TOPIC','MQTT_HUMI_TOPIC','MQTT_LED_TOPIC','DATABASE_URL'];
for(const key of required)if(!process.env[key])throw Error('Missing environment variable: '+key);
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DB_SSL==='true'?{rejectUnauthorized:false}:undefined,max:3});
const topics={temp:process.env.MQTT_TEMP_TOPIC,humi:process.env.MQTT_HUMI_TOPIC,led:process.env.MQTT_LED_TOPIC};
let latest={temperature:null,humidity:null,at:null};let connected=false;
function authorized(req,res,next){const supplied=req.get('x-dashboard-password')||'';const expected=process.env.DASHBOARD_PASSWORD;const a=Buffer.from(supplied),b=Buffer.from(expected);if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return res.status(401).json({error:'密碼錯誤'});next();}
app.get('/health',(req,res)=>res.json({ok:true,mqtt:connected}));
app.use('/api',authorized);
app.use(express.static('public'));
app.get('/api/latest',(req,res)=>res.json({...latest,mqtt:connected}));
app.get('/api/settings',async(req,res,next)=>{try{res.json((await pool.query('SELECT temp_limit,humi_limit,temp_alert,humi_alert FROM settings WHERE id=1')).rows[0]);}catch(e){next(e)}});
app.post('/api/settings',async(req,res,next)=>{try{const t=Number(req.body.temp_limit),h=Number(req.body.humi_limit);if(!Number.isFinite(t)||t< -40||t>80||!Number.isFinite(h)||h<0||h>100)return res.status(400).json({error:'溫度範圍 -40~80，濕度範圍 0~100'});await pool.query('UPDATE settings SET temp_limit=$1,humi_limit=$2 WHERE id=1',[t,h]);res.json({ok:true});}catch(e){next(e)}});
app.get('/api/history',async(req,res,next)=>{try{const start=new Date(req.query.start),end=new Date(req.query.end);if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||start>=end||end-start>31*86400000)return res.status(400).json({error:'請選擇不超過31天的有效時間區間'});const r=await pool.query('SELECT measured_at,temperature,humidity FROM readings WHERE measured_at BETWEEN $1 AND $2 ORDER BY measured_at ASC LIMIT 30000',[start,end]);res.json({rows:r.rows,limited:r.rows.length===30000});}catch(e){next(e)}});
app.post('/api/led',(req,res)=>{const cmd=String(req.body.command);if(!['0','1','2'].includes(cmd))return res.status(400).json({error:'無效指令'});if(!connected)return res.status(503).json({error:'MQTT未連線'});client.publish(topics.led,cmd,{qos:1,retain:false},err=>err?res.status(502).json({error:err.message}):res.json({ok:true,command:cmd}));});
app.use((err,req,res,next)=>{console.error(err);res.status(500).json({error:'伺服器錯誤，請查看 Render Logs'})});
async function notify(kind,text){const r=await pool.query('INSERT INTO notifications(kind,message) VALUES($1,$2) RETURNING id',[kind,text]);const id=r.rows[0].id;if(!process.env.LINE_CHANNEL_ACCESS_TOKEN||!process.env.LINE_USER_ID){console.warn('LINE credentials not configured');return;}
try{const response=await fetch('https://api.line.me/v2/bot/message/push',{method:'POST',headers:{Authorization:'Bearer '+process.env.LINE_CHANNEL_ACCESS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({to:process.env.LINE_USER_ID,messages:[{type:'text',text}]})});if(!response.ok)throw Error('LINE HTTP '+response.status+' '+(await response.text()).slice(0,300));await pool.query('UPDATE notifications SET delivered=true WHERE id=$1',[id]);}catch(e){console.error('LINE delivery failed',e.message);await pool.query('UPDATE notifications SET error=$1 WHERE id=$2',[e.message,id]);}}
// Serialize messages so alert transitions cannot race. State is committed before sending to avoid alert storms.
let queue=Promise.resolve();
async function processReading(topic,payload){const key=topic===topics.temp?'temperature':topic===topics.humi?'humidity':null;if(!key)return;const val=Number(payload.toString().trim());if(!Number.isFinite(val)||(key==='temperature'&&(val< -40||val>80))||(key==='humidity'&&(val<0||val>100)))return;
latest[key]=val;latest.at=new Date().toISOString();await pool.query(`INSERT INTO readings(${key}) VALUES($1)`,[val]);
const field=key==='temperature'?'temp':'humi',limitField=field+'_limit',alertField=field+'_alert';const db=await pool.connect();let event=null;
try{await db.query('BEGIN');const s=(await db.query('SELECT * FROM settings WHERE id=1 FOR UPDATE')).rows[0];const over=val>s[limitField];if(over!==s[alertField]){await db.query(`UPDATE settings SET ${alertField}=$1 WHERE id=1`,[over]);event={kind:field+(over?'_high':'_normal'),text:`【ESP32 ${field==='temp'?'溫度':'濕度'}${over?'超標警報':'恢復正常'}】\n目前數值：${val}${field==='temp'?'°C':'%'}\n設定上限：${s[limitField]}${field==='temp'?'°C':'%'}\n時間：${new Date().toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})}`};}await db.query('COMMIT');}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}if(event)await notify(event.kind,event.text);
}
const client=mqtt.connect(process.env.MQTT_URL,{username:process.env.MQTT_USERNAME||undefined,password:process.env.MQTT_PASSWORD||undefined,clientId:'cloud_'+crypto.randomBytes(6).toString('hex'),reconnectPeriod:3000,connectTimeout:15000});
client.on('connect',()=>{connected=true;console.log('MQTT connected');client.subscribe([...new Set([topics.temp,topics.humi])],{qos:1},e=>{if(e)console.error(e)})});client.on('close',()=>{connected=false});client.on('error',e=>console.error('MQTT:',e.message));
client.on('message',(topic,payload)=>{queue=queue.then(()=>processReading(topic,payload)).catch(e=>console.error('Processing:',e.message))});
const port=Number(process.env.PORT)||10000;app.listen(port,'0.0.0.0',()=>console.log('Listening on',port));
