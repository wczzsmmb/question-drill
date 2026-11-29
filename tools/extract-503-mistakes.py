#!/usr/bin/env python3
"""503 只读抽取：思政错过题 + 运筹全部判断/选择 + 运筹填空（去重），生成 data/source/503-mistakes-staging.json。
不改 503；只读 SQLite + 40 套模拟卷 markdown。用法：python3 tools/extract-503-mistakes.py"""
import sqlite3, re, json, os, glob, collections, datetime, html
from html.parser import HTMLParser

VAULT='/Users/chuanzhaowang/工程文件/vibe/obsidian/kaoyan/学习'
CENTRAL=f'{VAULT}/995——Sqlite数据库/检测与复盘/检测与复盘.sqlite'
POL=f'{VAULT}/995——Sqlite数据库/思想政治理论/思想政治理论——新版题库.sqlite'
WORK=f'{VAULT}/995——Sqlite数据库/工作台/工作台.sqlite'
MOCK=f'{VAULT}/896——运筹学/06——模拟卷'

def norm(s):
    s=re.sub(r'^\s*\d+\s*[．.、]\s*','',str(s or ''))
    s=s.replace('“','"').replace('”','"').replace('‘',"'").replace('’',"'")
    s=s.replace('（','(').replace('）',')').replace('，',',').replace('。','.').replace('；',';').replace('：',':')
    return re.sub(r'\s+','',s)

# ---------- POL ----------
c=sqlite3.connect(CENTRAL); c.row_factory=sqlite3.Row
c.execute(f"attach '{POL}' as pol")
pol_rows=c.execute("""
select li.learning_item_id li, li.canonical_code code, li.source_bank_id bank,
       q.question_id qid, q.question_type qtype, q.stem_text stem, q.answer_keys ans, q.answer_letter al,
       q.analysis_body analysis, q.exam_point ep, q.mnemonic mn, q.tip tip, q.option_discussion od,
       q.origin_chapter_code ch, q.chapter_path chap, q.seq seq,
       sum(case when a.result='wrong' then 1 else 0 end) wrongs
from pol.learning_items li
join pol.questions q using(question_id)
join runtime_confirmed_attempts a on a.global_item_id='POL:learning-item:'||li.learning_item_id
where a.effective=1 and a.result='wrong'
group by li.learning_item_id
order by q.origin_chapter_code, q.question_id
""").fetchall()
pol_opts=collections.defaultdict(list)
for r in c.execute("""
select o.question_id,o.option_key,o.content_text,o.is_answer
from pol.question_options o
where o.question_id in (
 select q.question_id from pol.learning_items li join pol.questions q using(question_id)
 join runtime_confirmed_attempts a on a.global_item_id='POL:learning-item:'||li.learning_item_id
 where a.effective=1 and a.result='wrong')
order by o.question_id,o.sort_order"""):
    pol_opts[r['question_id']].append(dict(r))

SUBJ={'MY':'马原','MZT':'毛中特','XSD':'新思想','SG':'史纲','SXFZ':'思修法基','DD':'时政'}
def pol_analysis(r):
    parts=[]
    if (r['analysis'] or '').strip(): parts.append('解析：'+r['analysis'].strip())
    if (r['ep'] or '').strip(): parts.append('考点：'+r['ep'].strip())
    if (r['mn'] or '').strip(): parts.append('口诀：'+r['mn'].strip())
    if (r['tip'] or '').strip(): parts.append('点拨：'+r['tip'].strip())
    if (r['od'] or '').strip(): parts.append('选项辨析：'+r['od'].strip())
    return '\n'.join(parts)
pol=[]
for r in pol_rows:
    opts=pol_opts.get(r['qid'],[])
    letters=[o['option_key'] for o in opts if o['is_answer']]
    ans=r['ans'] or ''.join(letters)
    pol.append({
        'source':'503-pol','external_id':f"li:{r['li']}",'canonical_code':r['code'],
        'bank_id':r['bank'],'subject':SUBJ.get(r['ch'],r['ch']),'chapter':r['ch'],
        'question_type':r['qtype'],'kind':'multi' if r['qtype']=='多选题' else 'single',
        'stem':r['stem'],'options':[{'key':o['option_key'],'text':o['content_text'],'is_answer':bool(o['is_answer'])} for o in opts],
        'answer':ans,'analysis':pol_analysis(r),'wrong_count':r['wrongs'],
        'source_path':r['chap'],
    })
print('POL',len(pol))

# ---------- OR objective ----------
w=sqlite3.connect(WORK); w.row_factory=sqlite3.Row
or_items=w.execute("""
select i.*, s.wrong_count, s.last_result from or_drill_item i
left join or_drill_state s using(item_key)
where i.kind in ('judge','choice')
order by i.chapter_code, i.kind, i.seq_no
""").fetchall()
or_obj=[]
for r in or_items:
    opts=json.loads(r['options_json'] or '[]')
    ans=r['answer'] or ''
    or_obj.append({
        'source':'503-or','external_id':r['item_key'],'chapter':r['chapter_code'],'chapter_name':r['chapter_name'],
        'kind':'multi' if len(ans)>1 else 'single','question_type':r['question_type'],
        'stem':r['stem'],'options':[{'key':o['key'],'text':o['text'],'is_answer':o['key'] in ans} for o in opts],
        'answer':ans,'analysis':r['analysis'] or '','wrong_count':r['wrong_count'] or 0,
        'source_path':r['source_path'],'source_title':r['source_title'],'suspect':bool(r['suspect']),
    })
print('OR objective',len(or_obj))

# ---------- OR fill: drill ----------
drill_rows=w.execute("select * from or_drill_item where kind='blank' order by chapter_code, seq_no").fetchall()
drill=[]
seen=set()
for r in drill_rows:
    n=norm(r['stem'])
    if n in seen: continue
    seen.add(n)
    try: aj=json.loads(r['answer_json'] or '[]')
    except: aj=[]
    bc=max(1,len(re.findall(r'_{2,}',r['stem'])))
    answers=[]
    for i in range(bc):
        v=aj[i] if i<len(aj) else []
        answers.append(v[0] if isinstance(v,list) and v else (v if isinstance(v,str) else ''))
    drill.append({
        'source':'503-or-fill','external_id':r['item_key'],'chapter':r['chapter_code'],'chapter_name':r['chapter_name'],
        'kind':'blank','question_type':'填空题','stem':r['stem'],'options':[],
        'blank_count':bc,'blank_answers':answers,'answer':'；'.join(answers),
        'analysis':r['analysis'] or '','source_path':r['source_path'],'source_title':r['source_title'],
    })
print('OR drill fill unique',len(drill))

# ---------- OR fill: 40 mock sets ----------
def norm_fill(s):
    s=re.sub(r'^\s*填空题\s*[:：]\s*','',str(s or ''))
    s=re.sub(r'\$[^$]*\$','M',s)
    s=re.sub(r'[^\u4e00-\u9fa5A-Za-z0-9]','',s)
    return s

fill_by=collections.defaultdict(list)
for d in sorted(glob.glob(f'{MOCK}/[0-9][0-9]——模拟卷*')):
    if not os.path.isdir(d): continue
    no=int(re.search(r'(\d+)——',os.path.basename(d)).group(1))
    files=glob.glob(os.path.join(d,'*——模拟卷*.md'))
    paper=[f for f in files if all(x not in f for x in ['·答案','·解析','·批改','·错题','总览'])]
    ansf=[f for f in files if '·答案' in f]
    anaf=[f for f in files if '·解析' in f]
    if not paper or not ansf: continue
    txt=open(paper[0]).read()
    fs=re.split(r'## 二、解答题',txt)[0]
    fills=[]
    for m in re.finditer(r'\*\*(\d+)\.\*\*\s*([\s\S]*?)(?=\n\*\*\d+\.\*\*|\Z)',fs):
        fills.append((int(m.group(1)),m.group(2).strip()))
    at=open(ansf[0]).read()
    anstab={}
    for m in re.finditer(r'^\|\s*(\d+)\s*\|\s*([\s\S]*?)\s*\|\s*/5\s*\|',at,re.M):
        anstab[int(m.group(1))]=m.group(2).strip()
    atab={}
    if anaf:
        ana=open(anaf[0]).read()
        # fill table: | 1 | ans | 考点 | 出处 |
        for m in re.finditer(r'^\|\s*(\d+)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|',ana,re.M):
            try: n=int(m.group(1))
            except: continue
            if n<=10: atab[n]=(m.group(3).strip(),m.group(4).strip())
    for no_q,stem in fills:
        a=anstab.get(no_q,'')
        if not a: continue
        fill_by[norm_fill(stem)].append({'set':no,'no':no_q,'stem':stem,'answer':a,'meta':atab.get(no_q,('',''))})
print('mock fill unique',len(fill_by))
# dedup vs drill
drill_norm={norm_fill(r['stem']) for r in drill}
setfill=[]
for k,v in fill_by.items():
    if k in drill_norm: continue
    first=v[0]
    bc=max(1,len(re.findall(r'_{2,}',first['stem'])))
    a=first['answer']
    # split by ; if count matches
    parts=[x.strip() for x in re.split(r'[；;]',a) if x.strip()]
    if bc>1 and len(parts)==bc: answers=parts
    else: answers=[a]
    meta=first['meta']
    ana=''
    if meta[0] or meta[1]:
        ana='考点：'+meta[0]+('\n出处：'+meta[1] if meta[1] else '')
    setfill.append({
        'source':'503-or-fill','external_id':f"mock:{first['set']}:{first['no']}",
        'chapter':'','chapter_name':'运筹填空（40套卷）','kind':'blank','question_type':'填空题',
        'stem':first['stem'],'options':[],'blank_count':bc,'blank_answers':answers,'answer':'；'.join(answers),
        'analysis':ana,'source_path':f'896——运筹学/06——模拟卷/{first["set"]:02d}——模拟卷{first["set"]}','source_title':f'模拟卷{first["set"]}·填空{first["no"]}',
        'appears_in':sorted({x['set'] for x in v}),
    })
print('set fill (dedup vs drill)',len(setfill))
or_fill=drill+setfill
print('OR fill total',len(or_fill))

# POL dedup vs app? keep all 706 per user
# group counts
print('POL by subject',collections.Counter(x['subject'] for x in pol))
print('OR obj by chapter',collections.Counter(x['chapter'] for x in or_obj))
print('OR fill by chapter',collections.Counter(x['chapter'] or 'FILL' for x in or_fill))

out={
 'generated_at':datetime.datetime.now().isoformat(timespec='seconds'),
 'scope':'content_only',
 'pol':pol,'or_objective':or_obj,'or_fill':or_fill,
}
path='/Users/chuanzhaowang/PARA项目管理/10——项目/04——考研/肖四肖八/data/source/503-mistakes-staging.json'
os.makedirs(os.path.dirname(path),exist_ok=True)
json.dump(out,open(path,'w'),ensure_ascii=False,indent=1)
print('WROTE',path,os.path.getsize(path)//1024,'KB')
