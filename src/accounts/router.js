'use strict';
const { randomUUID } = require('node:crypto');
const { extractBearerToken } = require('../wallet-api/auth');
function mountAccounts(app, pool, fallback) {
  const auth = { async verify(token) {
    const { rows } = await pool.query('SELECT u.id AS "userId", u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=$1', [token]);
    return rows[0] || fallback.verify(token);
  } };
  const route = (method, path, roles, handler) => app[method](path, require('express').json(), async (req,res) => {
    try {
      const user = roles ? await auth.verify(extractBearerToken(req.headers.authorization)) : null;
      if (roles && !user) return res.status(401).json({error:'Authentication required'});
      if (roles && !roles.includes(user.role)) return res.status(403).json({error:'Forbidden'});
      await handler(req,res,user);
    } catch (err) { res.status(['23505','22P02','23502'].includes(err.code) ? 400 : 500).json({error:'Request failed'}); }
  });
  const all = ['CUSTOMER','AGENT','ADMIN','SUPPORT'];
  route('post','/accounts/register',null,async(req,res)=>{
    const {name,phone,pushToken}=req.body;
    if (!name || !phone) return res.status(400).json({error:'name and phone required'});
    const id=randomUUID(), token=randomUUID(), client=await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("INSERT INTO users(id,name,phone,role,push_token) VALUES($1,$2,$3,'CUSTOMER',$4)",[id,name,phone,pushToken || `demo-${id}`]);
      await client.query('INSERT INTO wallets(user_id) VALUES($1)',[id]);
      await client.query('INSERT INTO sessions VALUES($1,$2)',[token,id]);
      await client.query('COMMIT');
      res.status(201).json({userId:id,token,verificationLevel:'BASIC'});
    } catch(err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
  });
  route('get','/accounts/me',all,async(req,res,user)=>res.json((await pool.query('SELECT id,name,phone,role,verification_level,status FROM users WHERE id=$1',[user.userId])).rows[0]));
  route('get','/billers',all,async(req,res)=>res.json((await pool.query('SELECT * FROM biller_catalog WHERE active ORDER BY code')).rows));
  route('get','/billers/:code',all,async(req,res)=>{const row=(await pool.query('SELECT * FROM biller_catalog WHERE code=$1 AND active',[req.params.code])).rows[0]; return row?res.json(row):res.sendStatus(404);});
  route('get','/admin/billers',['ADMIN'],async(req,res)=>res.json((await pool.query('SELECT * FROM biller_catalog ORDER BY code')).rows));
  route('put','/admin/billers/:code',['ADMIN'],async(req,res,user)=>{
    const {name,inputField,active}=req.body;
    if(!name || !inputField || typeof active !== 'boolean') return res.sendStatus(400);
    const client=await pool.connect();
    try { await client.query('BEGIN'); await client.query('INSERT INTO biller_catalog VALUES($1,$2,$3,$4) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,input_field=EXCLUDED.input_field,active=EXCLUDED.active',[req.params.code,name,inputField,active]); await client.query("INSERT INTO audit_log(actor_id,action,entity_type,reason) VALUES($1,'CATALOG_UPDATE','biller',$2)",[user.userId,req.params.code]); await client.query('COMMIT'); res.sendStatus(204); } catch(err){await client.query('ROLLBACK');throw err;} finally{client.release();}
  });
  route('get','/support/payments/:id',['SUPPORT','ADMIN'],async(req,res)=>{
    const payment=(await pool.query('SELECT * FROM payments WHERE id=$1',[req.params.id])).rows[0];
    if(!payment)return res.sendStatus(404);
    res.json({payment,history:(await pool.query('SELECT * FROM payment_history WHERE payment_id=$1 ORDER BY seq',[payment.id])).rows});
  });
  return auth;
}
module.exports={mountAccounts};
