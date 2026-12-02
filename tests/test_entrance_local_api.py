"""Explicit local Supabase integration test; run as a script, not against production."""
import base64
import json
import os
import subprocess
import uuid
from urllib.request import Request, urlopen
from urllib.error import HTTPError

def main():
    cli = os.environ.get('SUPABASE_CLI', 'supabase')
    cfg = json.loads(subprocess.check_output([cli, 'status', '-o', 'json'], stderr=subprocess.DEVNULL))
    base = cfg['API_URL']
    assert base in ('http://127.0.0.1:54321', 'http://localhost:54321'), 'Local only'
    anon, admin = cfg['ANON_KEY'], cfg['SERVICE_ROLE_KEY']
    rid = str(uuid.uuid4())
    path = '2026-12-02/' + rid + '.jpg'
    def req(method, path, body=None, key=anon, content='application/json', prefer=None):
        data = body if isinstance(body, bytes) else json.dumps(body).encode() if body is not None else None
        headers = {'apikey': key, 'Authorization': 'Bearer '+key, 'Content-Type': content}
        if prefer: headers['Prefer'] = prefer
        try:
            with urlopen(Request(base+path, data=data, headers=headers, method=method), timeout=15) as res:
                return res.status, res.read()
        except HTTPError as e:
            return e.code, e.read()
    table = '/rest/v1/entrances_test'
    obj = '/storage/v1/object/entrance-photos-test/' + path
    try:
        # Storage validates MIME type; contents are a small valid JPEG generated locally.
        from PIL import Image
        import io
        image = io.BytesIO(); Image.new('RGB', (2, 2), 'white').save(image, format='JPEG')
        assert req('POST', obj, image.getvalue(), content='image/jpeg')[0] in (200,201)
        row = dict(id=rid,recorded_at='2026-12-02T00:00:00Z',building_name='Local API test',pin_lat=37.38,pin_lon=126.67,status='pending',photo_path=path,client_id=str(uuid.uuid4()))  # 공개 키 제보는 휴대폰 ID가 있어야 한다
        for _ in range(2):
            code, body = req('POST', table, row, prefer='return=minimal')
            assert (code in (200,201,204)) if _ == 0 else (code == 409 and json.loads(body)['code'] == '23505'), (code,body.decode())
        code, body = req('GET', table+'?select=id,status&id=eq.'+rid)
        assert code==200 and json.loads(body)==[]
        private = '/storage/v1/object/authenticated/entrance-photos-test/'+path
        assert req('GET', private)[0] >= 400, 'Pending photo leaked'
        assert req('GET', '/storage/v1/object/public/entrance-photos-test/'+path)[0] >= 400
        assert req('PATCH',table+'?id=eq.'+rid,{'status':'approved'})[0] >= 400
        assert req('PATCH',table+'?id=eq.'+rid,{'status':'approved'},key=admin)[0] in (200,204)
        code, body = req('GET',table+'?select=id,status&id=eq.'+rid)
        assert code==200 and len(json.loads(body))==1
        assert req('GET',private)[0]==200, 'Approved photo unavailable'
        assert req('PATCH',table+'?id=eq.'+rid,{'status':'rejected'},key=admin)[0] in (200,204)
        assert req('GET',private)[0]>=400, 'Rejected photo leaked'
        print('PASS: real local API pending/retry, hidden row/photo, approval protection, approved photo read, rejected photo hidden')
    finally:
        req('DELETE',table+'?id=eq.'+rid,key=admin)
        req('DELETE','/storage/v1/object/entrance-photos-test',{'prefixes':[path]},key=admin)

if __name__ == '__main__':
    main()
