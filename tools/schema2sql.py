#!/usr/bin/env python3
"""Sandbox-only helper: converts prisma/schema.prisma into PostgreSQL DDL that follows
Prisma's own naming conventions (Table_pkey, Table_col_key, Table_col_idx, Table_col_fkey).
On a normal machine use `prisma migrate dev` instead. Usage: schema2sql.py schema.prisma > migration.sql"""
import re, sys
src = open(sys.argv[1]).read()
enums = {}
for m in re.finditer(r'enum (\w+) \{\n(.*?)\n\}', src, re.S):
    enums[m.group(1)] = [v.strip() for v in m.group(2).split('\n') if v.strip()]
models = {}
for m in re.finditer(r'model (\w+) \{\n(.*?)\n\}', src, re.S):
    models[m.group(1)] = m.group(2)
SCALAR = {'String':'TEXT','Int':'INTEGER','Boolean':'BOOLEAN','DateTime':'TIMESTAMP(3)','Json':'JSONB','Decimal':'DECIMAL(65,30)','Float':'DOUBLE PRECISION','BigInt':'BIGINT'}
info = {}
for name, body in models.items():
    fields, attrs = [], []
    for line in body.split('\n'):
        line = line.split('//')[0].strip()
        if not line: continue
        if line.startswith('@@'): attrs.append(line); continue
        mm = re.match(r'(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$', line)
        if not mm: continue
        fname, ftype, arr, opt, rest = mm.groups()
        fields.append(dict(name=fname, type=ftype, arr=bool(arr), opt=bool(opt), rest=rest or ''))
    info[name] = dict(fields=fields, attrs=attrs)
def is_rel(f): return f['type'] in models
def q(s): return '"%s"' % s
def default_sql(f):
    m = re.search(r'@default\(((?:[^()]|\([^()]*\))*)\)', f['rest'])
    if not m: return None
    v = m.group(1)
    if v in ('cuid()','uuid()','autoincrement()'): return None
    if v == 'now()': return 'CURRENT_TIMESTAMP'
    if v in ('true','false'): return v.upper()
    if f['type'] in enums: return "'%s'" % v
    if f['type'] == 'String': return "'%s'" % v.strip('"')
    return v
out, fks, idx = [], [], []
for en, vals in enums.items():
    out.append('-- CreateEnum\nCREATE TYPE %s AS ENUM (%s);\n' % (q(en), ', '.join("'%s'" % v for v in vals)))
for name, d in info.items():
    cols, pk = [], None
    for f in d['fields']:
        if is_rel(f): continue
        t = f['type']
        if t in enums: sql = q(t)
        else:
            sql = SCALAR[t]
            m = re.search(r'@db\.Decimal\((\d+),\s*(\d+)\)', f['rest'])
            if m: sql = 'DECIMAL(%s,%s)' % m.groups()
        if f['arr']: sql += '[]'
        col = '    %s %s' % (q(f['name']), sql)
        if not f['opt'] and not f['arr']: col += ' NOT NULL'
        dv = default_sql(f)
        if dv is not None: col += ' DEFAULT ' + dv
        cols.append(col)
        if '@id' in f['rest']: pk = [f['name']]
        if re.search(r'@unique\b', f['rest']):
            idx.append('CREATE UNIQUE INDEX %s ON %s(%s);' % (q('%s_%s_key'%(name,f['name'])), q(name), q(f['name'])))
    for a in d['attrs']:
        m = re.match(r'@@id\(\[(.*?)\]\)', a)
        if m: pk = [x.strip() for x in m.group(1).split(',')]
        m = re.match(r'@@unique\(\[(.*?)\]\)', a)
        if m:
            cs = [x.strip() for x in m.group(1).split(',')]
            idx.append('CREATE UNIQUE INDEX %s ON %s(%s);' % (q('%s_%s_key'%(name,'_'.join(cs))), q(name), ', '.join(q(c) for c in cs)))
        m = re.match(r'@@index\(\[(.*?)\]\)', a)
        if m:
            cs = [x.strip() for x in m.group(1).split(',')]
            idx.append('CREATE INDEX %s ON %s(%s);' % (q('%s_%s_idx'%(name,'_'.join(cs))), q(name), ', '.join(q(c) for c in cs)))
    cols.append('    CONSTRAINT %s PRIMARY KEY (%s)' % (q(name+'_pkey'), ', '.join(q(c) for c in pk)))
    out.append('-- CreateTable\nCREATE TABLE %s (\n%s\n);\n' % (q(name), ',\n'.join(cols)))
    for f in d['fields']:
        if not is_rel(f) or f['arr']: continue
        m = re.search(r'@relation\([^)]*fields:\s*\[(.*?)\],\s*references:\s*\[(.*?)\](?:,\s*onDelete:\s*(\w+))?', f['rest'])
        if not m: continue
        fc = [x.strip() for x in m.group(1).split(',')]; rc = [x.strip() for x in m.group(2).split(',')]
        od = m.group(3)
        nullable = f['opt']
        action = {'Cascade':'CASCADE','Restrict':'RESTRICT','SetNull':'SET NULL'}.get(od, 'SET NULL' if nullable else 'RESTRICT')
        fks.append('ALTER TABLE %s ADD CONSTRAINT %s FOREIGN KEY (%s) REFERENCES %s(%s) ON DELETE %s ON UPDATE CASCADE;' % (
            q(name), q('%s_%s_fkey'%(name,'_'.join(fc))), ', '.join(q(c) for c in fc), q(f['type']), ', '.join(q(c) for c in rc), action))
print('\n'.join(out)); print('-- CreateIndex'); print('\n'.join(idx)); print('\n-- AddForeignKey'); print('\n'.join(fks))
