"""Isolated loopback implementation of the API v2 routes used by the basket."""
import json, os, secrets, sqlite3, sys, time, signal, unicodedata, shutil
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import unquote,urlsplit
home=Path(sys.argv[1]).resolve()
vault=home/'02_加工素材库'
vault.mkdir(parents=True,exist_ok=True)
final=home/'03_最终成品知识库'
final.mkdir(exist_ok=True)
token=secrets.token_urlsafe(32)
db=sqlite3.connect(home/'lessons.sqlite')
library=sqlite3.connect(home/'library.sqlite')
db.execute('create table if not exists lessons(id text primary key,title text,created_at integer)')
library.executescript('create table if not exists courses(id text primary key);create table if not exists assets(id text references courses(id), rel_path text, size integer,primary key(id,rel_path));')
for c in [db,library]:
    c.execute('pragma journal_mode=WAL')
    c.execute('pragma foreign_keys=ON')
def lessons():
    return [dict(id=i,title=t,created_at=n,updated_at=n) for i,t,n in db.execute('select * from lessons')]
def files(i):
    return [dict(rel_path=unicodedata.normalize('NFC',p.relative_to(vault/i).as_posix()),size=p.stat().st_size) for p in (vault/i).rglob('*') if p.is_file() and p.name!='lesson_meta.json']
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        name=unquote(urlsplit(self.path).path)
        body=json.loads(self.rfile.read(int(self.headers.get('Content-Length',0))) or b'{}')
        if name!='/api/health' and self.headers.get('X-Quanke-Token')!=token:return self.send_error(403)
        data={'ok':True}
        if name=='/api/health':data.update(service='quanke',version='7.3.0')
        elif name=='/api/status':data.update(home=str(home))
        elif name=='/api/lessons' and self.command=='GET':data.update(lessons=lessons())
        elif name=='/api/library/reindex':
            if (home/'interrupt').exists():
                (home/'interrupt').unlink()
                os.kill(os.getpid(),signal.SIGKILL)
            with library:
                library.execute('delete from assets')
                library.execute('delete from courses')
                for row in lessons():
                    i=row['id']
                    library.execute('insert into courses values(?)',(i,))
                    library.executemany('insert into assets values(?,?,?)',[(i,x['rel_path'],x['size']) for x in files(i)])
        elif name.startswith('/api/lessons'):
            i=body['lesson_id'] if self.command=='POST' else name.split('/')[-1]
            if not i or i.startswith('.') or Path(i).name!=i or (vault/i).is_symlink():return self.send_error(400)
            with db:
                if self.command=='POST':
                    (vault/i).mkdir()
                    db.execute('insert into lessons values(?,?,?)',(i,body['title'],int(time.time())))
                if self.command=='PATCH':db.execute('update lessons set title=? where id=?',(body['title'],i))
                data.update(lesson=next(x for x in lessons() if x['id']==i),files={'processed':files(i),'final':[]})
                if self.command in ('POST','PATCH'):(vault/i/'lesson_meta.json').write_text(json.dumps(data['lesson']),encoding='utf8')
                if self.command=='DELETE':
                    if files(i):return self.send_error(409)
                    db.execute('delete from lessons where id=?',(i,))
                    shutil.rmtree(vault/i)
        else:return self.send_error(404)
        payload=json.dumps(data).encode()
        self.send_response(200);self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload)
    do_PATCH=do_DELETE=do_POST=do_GET
server=HTTPServer(('127.0.0.1',0),Handler)
temp=home/'new'
temp.write_text(json.dumps(dict(pid=os.getpid(),port=server.server_port,api_version='2',app_version='7.3.0',token=token)),encoding='utf8')
temp.chmod(0o600)
temp.replace(home/'runtime.json')
print('ready',flush=True)
server.serve_forever()

