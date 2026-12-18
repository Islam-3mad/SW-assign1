'use strict';
function create(){
  const pool=new (require('pg').Pool)({host:process.env.DB_HOST,port:Number(process.env.DB_PORT||5432),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME});
  return {async getContact(id){return (await pool.query('SELECT phone,push_token AS "pushToken" FROM users WHERE id=$1',[id])).rows[0] || null;}};
}
module.exports={create};
