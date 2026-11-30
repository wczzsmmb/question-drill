import fs from 'node:fs';
import path from 'node:path';
import { type DB, nowIso } from './index.js';
import { snapshotFromRow } from '../services/questionService.js';

export interface SeedOptions {
  force?: boolean;
  attachmentsDir?: string;
  /** 演示数据里的个人记录（解析/标注/复习记录）写到哪个账号，默认 1 号 */
  userId?: number;
}

interface SeedQuestion {
  type: 'single' | 'multi';
  stem: string;
  options: string[];
  correct: string;
  analysis: string;
  kps: string[];
  allowShuffle?: boolean;
  requirement?: 'memorize' | 'understand' | 'direct';
}

interface SeedPaper {
  name: string;
  year: number;
  questions: SeedQuestion[];
}

interface SeedCollection {
  name: string;
  description: string;
  papers: SeedPaper[];
}

const CATEGORY: Record<string, string> = {
  唯物论: '马原',
  辩证法: '马原',
  认识论: '马原',
  唯物史观: '马原',
  马克思主义哲学: '马原',
  马克思主义政治经济学: '马原',
  剩余价值理论: '马原',
  垄断资本主义: '马原',
  科学社会主义: '马原',
  毛泽东思想: '毛中特',
  新民主主义革命: '毛中特',
  社会主义改造理论: '毛中特',
  邓小平理论: '毛中特',
  社会主义市场经济: '毛中特',
  习近平新时代中国特色社会主义思想: '毛中特',
  中国式现代化: '毛中特',
  全过程人民民主: '毛中特',
  党史: '史纲',
  抗日战争: '史纲',
  社会主义核心价值观: '思修法基',
  思想道德与法治: '思修法基',
  全面依法治国: '思修法基',
  时政: '时政',
  人类命运共同体: '时政',
  总体国家安全观: '时政',
  共同富裕: '毛中特',
  新发展理念: '毛中特',
  党的建设: '毛中特',
  生态文明: '毛中特',
  文化自信: '毛中特',
};

const DEMO_NOTICE =
  '原创演示题库：题目与解析均为本项目编写的演示内容，不是肖秀荣老师的原题或原解析，仅用于验证练习、记录、标注与背诵功能。';

const COLLECTIONS: SeedCollection[] = [
  {
    name: '肖秀荣八套卷（演示）',
    description: `肖秀荣八套卷演示题集。${DEMO_NOTICE}`,
    papers: [
      {
        name: '第三套',
        year: 2026,
        questions: [
          {
            type: 'single',
            stem: '物质的唯一特性是（ ）。',
            options: ['运动性', '客观实在性', '可知性', '具体形态的多样性'],
            correct: 'B',
            analysis:
              '物质是不依赖于人的意识、并能为人的意识所反映的客观实在。客观实在性是物质的唯一特性；运动是物质的根本属性和存在方式，不能把二者混为一谈。',
            kps: ['唯物论'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '意识的能动作用有多个表现，其中最突出的是（ ）。',
            options: [
              '意识活动具有目的性和计划性',
              '意识活动具有自觉选择性',
              '意识通过实践指导人们改造客观世界',
              '意识活动具有创造性',
            ],
            correct: 'C',
            analysis:
              '意识的能动作用表现为：目的性、计划性、创造性，指导实践改造客观世界，以及调控人体生理活动。其中，最突出的表现是意识能够指导实践，把观念的东西变成现实的东西。',
            kps: ['唯物论', '认识论'],
            requirement: 'understand',
          },
          {
            type: 'single',
            stem: '“具体问题具体分析”这一方法论的哲学依据是（ ）。',
            options: ['矛盾的普遍性', '矛盾的特殊性', '矛盾的同一性', '矛盾的斗争性'],
            correct: 'B',
            analysis:
              '矛盾的特殊性是指不同事物的矛盾各有其特点。坚持具体问题具体分析，就是在矛盾普遍性原理指导下，具体分析矛盾的特殊性，并找出解决矛盾的正确方法。这是马克思主义活的灵魂。',
            kps: ['辩证法'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '实现由感性认识向理性认识飞跃，首要的条件是（ ）。',
            options: [
              '掌握丰富、真实、合乎实际的感性材料',
              '熟练运用归纳和演绎的方法',
              '形成概念、判断和推理',
              '立即回到实践中检验',
            ],
            correct: 'A',
            analysis:
              '由感性认识上升到理性认识，需要两个条件：一是掌握丰富、真实、合乎实际的感性材料；二是运用科学的思维方法对感性材料进行加工制作。前者是首要条件。D 项属于理性认识回到实践的环节。',
            kps: ['认识论'],
            requirement: 'understand',
          },
          {
            type: 'single',
            stem: '下列属于社会意识相对独立性表现的是（ ）。',
            options: [
              '社会存在决定社会意识',
              '社会意识与社会存在的发展具有不完全同步性',
              '社会意识总是随着社会存在的变化立即变化',
              '社会意识对社会存在没有任何反作用',
            ],
            correct: 'B',
            analysis:
              '社会意识相对独立性的表现包括：与社会存在发展具有不完全同步性；与经济发展水平具有不平衡性；具有历史继承性；各形式之间相互影响；对社会存在具有能动的反作用。B 项正确。',
            kps: ['唯物史观'],
            requirement: 'understand',
          },
          {
            type: 'single',
            stem: '资本积累的源泉是（ ）。',
            options: ['不变资本', '可变资本', '剩余价值', '劳动力商品'],
            correct: 'C',
            analysis:
              '资本积累是把剩余价值转化为资本，即剩余价值的资本化。剩余价值是资本积累的源泉，而资本积累又是扩大再生产的重要源泉。',
            kps: ['剩余价值理论'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '垄断利润归根到底来源于（ ）。',
            options: [
              '垄断组织任意提高价格',
              '无产阶级在生产过程中创造的剩余价值',
              '对消费者的欺诈',
              '国家的财政补贴',
            ],
            correct: 'B',
            analysis:
              '垄断利润是垄断资本家凭借垄断地位获得的超过平均利润的高额利润。垄断价格只是实现垄断利润的手段，垄断利润归根到底来自无产阶级在生产过程中创造的剩余价值，以及通过再分配转移来的部分价值。',
            kps: ['垄断资本主义'],
            requirement: 'understand',
          },
          {
            type: 'single',
            stem: '新民主主义革命总路线的领导力量是（ ）。',
            options: ['农民阶级', '无产阶级', '城市小资产阶级', '民族资产阶级'],
            correct: 'B',
            analysis:
              '新民主主义革命是无产阶级领导的、人民大众的、反对帝国主义、封建主义和官僚资本主义的革命。无产阶级的领导权是新民主主义革命区别于旧民主主义革命的根本标志。',
            kps: ['新民主主义革命'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '党在过渡时期总路线的主体是（ ）。',
            options: [
              '对农业的社会主义改造',
              '对手工业的社会主义改造',
              '社会主义工业化',
              '对资本主义工商业的社会主义改造',
            ],
            correct: 'C',
            analysis:
              '过渡时期总路线可以概括为“一化三改”。“一化”即社会主义工业化，是总路线的主体；“三改”即对农业、手工业和资本主义工商业的社会主义改造。二者相互促进。',
            kps: ['社会主义改造理论'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '1981 年《关于建国以来党的若干历史问题的决议》对我国社会主义初级阶段主要矛盾的表述是（ ）。',
            options: [
              '人民日益增长的美好生活需要和不平衡不充分的发展之间的矛盾',
              '人民日益增长的物质文化需要同落后的社会生产之间的矛盾',
              '无产阶级同资产阶级之间的矛盾',
              '人民大众同封建主义之间的矛盾',
            ],
            correct: 'B',
            analysis:
              '1981 年历史决议指出，在社会主义改造基本完成以后，我国所要解决的主要矛盾是人民日益增长的物质文化需要同落后的社会生产之间的矛盾。新时代这一矛盾已经转化为人民日益增长的美好生活需要和不平衡不充分的发展之间的矛盾。',
            kps: ['邓小平理论', '习近平新时代中国特色社会主义思想'],
            requirement: 'understand',
          },
          {
            type: 'single',
            stem: '我国确立社会主义市场经济体制改革目标的会议是（ ）。',
            options: ['党的十二大', '党的十三大', '党的十四大', '党的十五大'],
            correct: 'C',
            analysis:
              '1992 年党的十四大明确提出，我国经济体制改革的目标是建立社会主义市场经济体制，使市场在社会主义国家宏观调控下对资源配置起基础性作用。',
            kps: ['社会主义市场经济', '党史'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '新时代我国社会主要矛盾是（ ）。',
            options: [
              '人民日益增长的物质文化需要同落后的社会生产之间的矛盾',
              '人民日益增长的美好生活需要和不平衡不充分的发展之间的矛盾',
              '人民日益增长的美好生活需要同落后的社会生产之间的矛盾',
              '人民日益增长的物质文化需要同不平衡不充分的发展之间的矛盾',
            ],
            correct: 'B',
            analysis:
              '党的十九大指出，中国特色社会主义进入新时代，我国社会主要矛盾已经转化为人民日益增长的美好生活需要和不平衡不充分的发展之间的矛盾。这一变化没有改变我国仍处于并将长期处于社会主义初级阶段的基本国情。',
            kps: ['习近平新时代中国特色社会主义思想'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '遵义会议的重大历史意义是（ ）。',
            options: [
              '提出“枪杆子里面出政权”',
              '确立思想建党、政治建军原则',
              '事实上确立毛泽东同志在党中央和红军的领导地位，党在政治上开始走向成熟',
              '确立毛泽东思想为党的指导思想',
            ],
            correct: 'C',
            analysis:
              '1935 年遵义会议集中解决当时具有决定意义的军事和组织问题，事实上确立了毛泽东同志在党中央和红军的领导地位，开始形成以毛泽东同志为核心的党的第一代中央领导集体，开启了党独立自主解决中国革命实际问题的新阶段。',
            kps: ['党史'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '抗日民族统一战线的策略总方针是（ ）。',
            options: [
              '发展进步势力、争取中间势力、孤立顽固势力',
              '有理、有利、有节',
              '长期共存、互相监督',
              '团结—批评—团结',
            ],
            correct: 'A',
            analysis:
              '党在抗日民族统一战线中的策略总方针是发展进步势力、争取中间势力、孤立顽固势力。同顽固派斗争的原则是有理、有利、有节；C 项是处理与民主党派关系的方针。',
            kps: ['抗日战争', '毛泽东思想'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '社会主义核心价值观在个人层面的要求是（ ）。',
            options: [
              '富强、民主、文明、和谐',
              '自由、平等、公正、法治',
              '爱国、敬业、诚信、友善',
              '和平、发展、公平、正义',
            ],
            correct: 'C',
            analysis:
              '社会主义核心价值观分为三个层面：国家层面是富强、民主、文明、和谐；社会层面是自由、平等、公正、法治；个人层面是爱国、敬业、诚信、友善。',
            kps: ['社会主义核心价值观'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '中国式现代化的本质要求中，管总、管根本的是（ ）。',
            options: [
              '实现高质量发展',
              '坚持中国共产党领导，坚持中国特色社会主义',
              '发展全过程人民民主',
              '推动构建人类命运共同体',
            ],
            correct: 'B',
            analysis:
              '中国式现代化的本质要求包括坚持中国共产党领导，坚持中国特色社会主义，实现高质量发展，发展全过程人民民主，丰富人民精神世界，实现全体人民共同富裕，促进人与自然和谐共生，推动构建人类命运共同体，创造人类文明新形态。其中坚持党的领导、坚持中国特色社会主义是管总、管根本的要求。',
            kps: ['中国式现代化'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '唯物辩证法的总特征是（ ）。',
            options: ['联系的观点', '发展的观点', '矛盾的观点', '实践的观点'],
            correct: 'AB',
            analysis:
              '联系的观点和发展的观点是唯物辩证法的总特征。矛盾的观点是唯物辩证法的根本观点，对立统一规律是唯物辩证法的实质和核心；实践的观点是马克思主义认识论的首要的和基本的观点。',
            kps: ['辩证法'],
            requirement: 'memorize',
          },
          {
            type: 'multi',
            stem: '关于认识运动的基本规律，下列表述正确的有（ ）。',
            options: [
              '认识是一个从实践到认识、再从认识到实践的循环往复过程',
              '认识具有反复性',
              '认识具有无限性',
              '以上 A、B、C 均正确',
            ],
            correct: 'ABCD',
            analysis:
              '认识运动是一个实践、认识、再实践、再认识的循环往复以至无穷的辩证发展过程。认识具有反复性和无限性，表现为螺旋式上升或波浪式前进。本题选项存在位置依赖表述，因此该题默认禁止打乱选项。',
            kps: ['认识论'],
            allowShuffle: false,
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '关于生产力与生产关系的辩证关系，下列表述正确的有（ ）。',
            options: [
              '生产力决定生产关系',
              '生产关系反作用于生产力',
              '生产关系一定要适合生产力状况',
              '生产关系越先进越好',
            ],
            correct: 'ABC',
            analysis:
              '生产力决定生产关系，生产关系对生产力具有能动的反作用：适合生产力状况时促进发展，不适合时阻碍发展。生产关系一定要适合生产力状况是人类社会发展的一般规律，不能脱离生产力水平抽象地说“越先进越好”。',
            kps: ['唯物史观'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '关于商品二因素与劳动二重性，下列表述正确的有（ ）。',
            options: [
              '使用价值是价值的物质承担者',
              '具体劳动创造使用价值',
              '抽象劳动形成价值',
              '生产商品的同一劳动既是具体劳动又是抽象劳动',
            ],
            correct: 'ABCD',
            analysis:
              '商品是使用价值和价值的矛盾统一体。具体劳动创造使用价值，抽象劳动形成价值；同一劳动过程既表现为具体劳动，又表现为抽象劳动。劳动二重性学说是理解马克思主义政治经济学的枢纽。',
            kps: ['马克思主义政治经济学'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '产业资本循环的相关表述，正确的有（ ）。',
            options: [
              '经历购买、生产、售卖三个阶段',
              '依次采取货币资本、生产资本、商品资本三种职能形式',
              '连续进行需要空间上并存和时间上继起',
              '循环的目的是价值增殖',
            ],
            correct: 'ABCD',
            analysis:
              '产业资本循环是三个阶段和三种职能形式的统一。购买阶段为剩余价值生产准备条件，生产阶段生产剩余价值，售卖阶段实现剩余价值。保持循环连续性的条件是三种职能形式在空间上并存、在时间上继起。',
            kps: ['剩余价值理论'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '科学社会主义的基本原则包括（ ）。',
            options: ['生产资料公有制', '按劳分配', '无产阶级专政或人民民主', '共产党领导'],
            correct: 'ABCD',
            analysis:
              '科学社会主义基本原则主要包括：在生产资料公有制基础上组织社会生产，实行按劳分配，坚持无产阶级专政或人民民主，坚持共产党领导，最终实现人的自由全面发展等。',
            kps: ['科学社会主义'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '毛泽东思想活的灵魂是（ ）。',
            options: ['实事求是', '群众路线', '独立自主', '统一战线'],
            correct: 'ABC',
            analysis:
              '实事求是、群众路线、独立自主是毛泽东思想活的灵魂。统一战线、武装斗争、党的建设是中国革命战胜敌人的三大法宝，不能混淆。',
            kps: ['毛泽东思想'],
            requirement: 'memorize',
          },
          {
            type: 'multi',
            stem: '新民主主义革命战胜敌人的三大法宝是（ ）。',
            options: ['统一战线', '武装斗争', '党的建设', '土地革命'],
            correct: 'ABC',
            analysis:
              '毛泽东在《〈共产党人〉发刊词》中指出，统一战线、武装斗争、党的建设，是中国共产党在中国革命中战胜敌人的三个法宝。土地革命是中国革命道路的重要内容，但不是三大法宝之一。',
            kps: ['新民主主义革命', '毛泽东思想'],
            requirement: 'memorize',
          },
          {
            type: 'multi',
            stem: '我国社会主义改造的历史经验包括（ ）。',
            options: [
              '坚持社会主义工业化与社会主义改造同时并举',
              '采取和平赎买等逐步过渡的形式',
              '把对所有制的改造同对人的改造结合起来',
              '脱离生产力发展水平盲目求纯',
            ],
            correct: 'ABC',
            analysis:
              '社会主义改造坚持发展生产力与变革生产关系相结合，采取逐步过渡、和平改造的方式，并把企业改造与人的改造结合起来。D 项脱离生产力实际，是应当汲取的历史教训，不是成功经验。',
            kps: ['社会主义改造理论'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '关于社会主义市场经济体制，下列表述正确的有（ ）。',
            options: [
              '市场在资源配置中起决定性作用',
              '更好发挥政府作用',
              '公有制为主体、多种所有制经济共同发展',
              '按劳分配为主体、多种分配方式并存',
            ],
            correct: 'ABCD',
            analysis:
              '社会主义市场经济体制既要使市场在资源配置中起决定性作用，又要更好发挥政府作用。公有制为主体、多种所有制经济共同发展是社会主义基本经济制度的重要内容；按劳分配为主体、多种分配方式并存是社会主义分配制度。',
            kps: ['社会主义市场经济'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '中国式现代化的中国特色包括（ ）。',
            options: [
              '人口规模巨大的现代化',
              '全体人民共同富裕的现代化',
              '物质文明和精神文明相协调的现代化',
              '人与自然和谐共生的现代化',
            ],
            correct: 'ABCD',
            analysis:
              '中国式现代化是人口规模巨大的现代化，是全体人民共同富裕的现代化，是物质文明和精神文明相协调的现代化，是人与自然和谐共生的现代化，是走和平发展道路的现代化。',
            kps: ['中国式现代化'],
            requirement: 'memorize',
          },
          {
            type: 'multi',
            stem: '全过程人民民主的特点包括（ ）。',
            options: ['全链条', '全方位', '全覆盖', '最广泛、最真实、最管用'],
            correct: 'ABCD',
            analysis:
              '全过程人民民主是社会主义民主政治的本质属性，具有全链条、全方位、全覆盖的特征，是最广泛、最真实、最管用的民主。人民代表大会制度是实现我国全过程人民民主的重要制度载体。',
            kps: ['全过程人民民主'],
            requirement: 'memorize',
          },
          {
            type: 'multi',
            stem: '“两个结合”是指（ ）。',
            options: [
              '马克思主义基本原理同中国具体实际相结合',
              '马克思主义基本原理同中华优秀传统文化相结合',
              '马克思主义同西方现代化模式相结合',
              '马克思主义同市场经济相结合',
            ],
            correct: 'AB',
            analysis:
              '“两个结合”是推进马克思主义中国化时代化的根本途径：把马克思主义基本原理同中国具体实际相结合、同中华优秀传统文化相结合。',
            kps: ['习近平新时代中国特色社会主义思想', '文化自信'],
            requirement: 'memorize',
          },
          {
            type: 'multi',
            stem: '关于生态文明建设，下列理念正确的有（ ）。',
            options: [
              '绿水青山就是金山银山',
              '山水林田湖草沙一体化保护和系统治理',
              '良好生态环境是最普惠的民生福祉',
              '先污染后治理',
            ],
            correct: 'ABC',
            analysis:
              '生态文明建设坚持绿水青山就是金山银山，坚持山水林田湖草沙一体化保护和系统治理，良好生态环境是最普惠的民生福祉。先污染后治理违背人与自然和谐共生，必须摒弃。',
            kps: ['生态文明'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '关于党的自我革命，下列表述正确的有（ ）。',
            options: [
              '全面从严治党永远在路上',
              '自我革命是党跳出历史周期率的第二个答案',
              '以党的自我革命引领社会革命',
              '可以用社会革命代替党的自我革命',
            ],
            correct: 'ABC',
            analysis:
              '勇于自我革命是中国共产党区别于其他政党的显著标志。自我革命是党跳出历史周期率的第二个答案，必须坚持全面从严治党，以党的自我革命引领社会革命。',
            kps: ['党的建设'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '全球发展倡议坚持的原则包括（ ）。',
            options: ['发展优先', '以人民为中心', '普惠包容', '零和博弈'],
            correct: 'ABC',
            analysis:
              '全球发展倡议坚持发展优先、以人民为中心、普惠包容、创新驱动、人与自然和谐共生、行动导向。零和博弈与构建人类命运共同体理念相悖。',
            kps: ['人类命运共同体', '时政'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '关于依法治国和以德治国，下列表述正确的有（ ）。',
            options: [
              '坚持依法治国和以德治国相结合',
              '法律是成文的道德，道德是内心的法律',
              '坚持宪法法律至上',
              '可以用道德代替法律',
            ],
            correct: 'ABC',
            analysis:
              '法治和德治相辅相成、相互促进。法律是成文的道德，道德是内心的法律。要坚持依法治国和以德治国相结合，坚持宪法法律至上，不能用道德代替法律。',
            kps: ['全面依法治国', '思想道德与法治'],
            requirement: 'understand',
          },
        ],
      },
    ],
  },
  {
    name: '肖秀荣四套卷（演示）',
    description: `肖秀荣四套卷演示题集。${DEMO_NOTICE}`,
    papers: [
      {
        name: '第一套',
        year: 2026,
        questions: [
          {
            type: 'single',
            stem: '哲学的基本问题是（ ）。',
            options: ['物质和运动的关系问题', '思维和存在的关系问题', '实践和认识的关系问题', '社会和自然的关系问题'],
            correct: 'B',
            analysis:
              '恩格斯指出，全部哲学，特别是近代哲学的重大的基本问题，是思维和存在的关系问题。它包括两个方面：思维和存在何者是第一性，以及思维能否正确认识存在。',
            kps: ['马克思主义哲学'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '唯物辩证法的实质和核心是（ ）。',
            options: ['质量互变规律', '否定之否定规律', '对立统一规律', '联系和发展的观点'],
            correct: 'C',
            analysis:
              '对立统一规律揭示了事物发展的源泉和动力，是唯物辩证法的实质和核心。联系的观点和发展的观点是总特征；质量互变规律、否定之否定规律是对立统一规律的具体展开。',
            kps: ['辩证法'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '关于感性认识和理性认识的关系，下列表述正确的是（ ）。',
            options: [
              '理性认识不依赖于感性认识',
              '感性认识有待于发展为理性认识',
              '感性认识比理性认识更可靠',
              '理性认识就是真理',
            ],
            correct: 'B',
            analysis:
              '感性认识是认识的初级阶段，理性认识是认识的高级阶段。理性认识依赖于感性认识，感性认识有待于发展为理性认识。割裂二者会导致唯理论或经验论。',
            kps: ['认识论'],
            requirement: 'understand',
          },
          {
            type: 'single',
            stem: '关于真理，下列表述正确的是（ ）。',
            options: [
              '真理是主观与客观相符合的认识',
              '任何真理都是绝对性和相对性的统一',
              '真理具有主观性，因人而异',
              '真理没有客观标准',
            ],
            correct: 'B',
            analysis:
              '真理是标志主观同客观相符合的哲学范畴，是人们对客观事物及其规律的正确反映。任何真理都既是绝对的又是相对的，是绝对性和相对性的统一。实践是检验真理的唯一标准。',
            kps: ['认识论'],
            requirement: 'understand',
          },
          {
            type: 'single',
            stem: '人类社会的基本矛盾是（ ）。',
            options: [
              '人与自然的矛盾',
              '生产力与生产关系、经济基础与上层建筑的矛盾',
              '阶级矛盾',
              '先进与落后的矛盾',
            ],
            correct: 'B',
            analysis:
              '生产力与生产关系、经济基础与上层建筑的矛盾，是人类社会的基本矛盾。这两对矛盾贯穿于人类社会发展的始终，是推动社会发展的基本动力。',
            kps: ['唯物史观'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '商品的价值量由（ ）决定。',
            options: ['个别劳动时间', '社会必要劳动时间', '供求关系', '使用价值的大小'],
            correct: 'B',
            analysis:
              '商品的价值量由生产商品的社会必要劳动时间决定，而不是由个别劳动时间决定。个别劳动时间低于社会必要劳动时间，商品生产者就能在竞争中处于有利地位。',
            kps: ['马克思主义政治经济学'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '资本主义经济危机的实质是（ ）。',
            options: ['生产绝对过剩', '生产相对过剩', '消费不足', '货币短缺'],
            correct: 'B',
            analysis:
              '资本主义经济危机的实质是生产相对过剩，即相对于劳动人民有支付能力的需求来说，社会生产的商品显得过剩，而不是与劳动人民的实际需要相比的绝对过剩。',
            kps: ['剩余价值理论'],
            requirement: 'understand',
          },
          {
            type: 'single',
            stem: '毛泽东思想形成的标志是（ ）。',
            options: [
              '新民主主义革命理论的形成',
              '农村包围城市、武装夺取政权革命道路理论的提出',
              '社会主义改造理论的形成',
              '人民民主专政理论的形成',
            ],
            correct: 'B',
            analysis:
              '土地革命战争时期，以毛泽东同志为主要代表的中国共产党人，把马克思主义基本原理同中国革命具体实际相结合，提出了农村包围城市、武装夺取政权的革命道路理论，标志着毛泽东思想的形成。',
            kps: ['毛泽东思想', '党史'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '新民主主义革命的性质是（ ）。',
            options: ['无产阶级社会主义革命', '资产阶级民主主义革命', '农民革命', '社会主义改造'],
            correct: 'B',
            analysis:
              '新民主主义革命在性质上仍然属于资产阶级民主主义革命，但它是无产阶级领导的、人民大众的、反对帝国主义、封建主义和官僚资本主义的革命，与旧民主主义革命有本质区别。',
            kps: ['新民主主义革命'],
            requirement: 'understand',
          },
          {
            type: 'single',
            stem: '我国社会主义基本制度确立的标志是（ ）。',
            options: [
              '1949 年新中国成立',
              '1954 年宪法颁布',
              '1956 年社会主义改造基本完成',
              '1957 年第一个五年计划完成',
            ],
            correct: 'C',
            analysis:
              '1956 年，对农业、手工业和资本主义工商业的社会主义改造基本完成，实现了生产资料私有制向社会主义公有制的转变，标志着社会主义基本制度在我国确立。',
            kps: ['社会主义改造理论', '党史'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '邓小平理论首要的基本理论问题是（ ）。',
            options: [
              '什么是社会主义、怎样建设社会主义',
              '建设什么样的党、怎样建设党',
              '实现什么样的发展、怎样发展',
              '新时代坚持和发展什么样的中国特色社会主义',
            ],
            correct: 'A',
            analysis:
              '邓小平理论围绕“什么是社会主义、怎样建设社会主义”这个首要的基本理论问题展开。“建设什么样的党、怎样建设党”是“三个代表”重要思想回答的问题；“实现什么样的发展、怎样发展”是科学发展观回答的问题。',
            kps: ['邓小平理论'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '贯彻“三个代表”重要思想，核心在（ ）。',
            options: ['坚持与时俱进', '坚持党的先进性', '坚持以人为本', '坚持依法治国'],
            correct: 'B',
            analysis:
              '贯彻“三个代表”重要思想，关键在坚持与时俱进，核心在坚持党的先进性，本质在坚持执政为民。',
            kps: ['党的建设'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '科学发展观的核心是（ ）。',
            options: ['发展', '以人为本', '全面协调可持续', '统筹兼顾'],
            correct: 'B',
            analysis:
              '科学发展观，第一要义是发展，核心是以人为本，基本要求是全面协调可持续，根本方法是统筹兼顾。',
            kps: ['习近平新时代中国特色社会主义思想'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '“两个确立”是指（ ）。',
            options: [
              '确立社会主义市场经济体制改革目标',
              '确立习近平同志党中央的核心、全党的核心地位，确立习近平新时代中国特色社会主义思想的指导地位',
              '确立全面建成小康社会目标',
              '确立全面从严治党方针',
            ],
            correct: 'B',
            analysis:
              '“两个确立”是党在新时代取得的重大政治成果：确立习近平同志党中央的核心、全党的核心地位，确立习近平新时代中国特色社会主义思想的指导地位。',
            kps: ['习近平新时代中国特色社会主义思想', '时政'],
            requirement: 'memorize',
          },
          {
            type: 'single',
            stem: '抗日战争取得胜利的决定性因素是（ ）。',
            options: [
              '苏联出兵中国东北',
              '美国在日本投放原子弹',
              '中国人民巨大的民族觉醒、空前的民族团结和英勇的民族抗争',
              '日本国内反战运动',
            ],
            correct: 'C',
            analysis:
              '中国人民抗日战争是近代以来中国人民反抗外敌入侵持续时间最长、规模最大、牺牲最多的民族解放斗争。中国人民巨大的民族觉醒、空前的民族团结和英勇的民族抗争，是抗战取得胜利的决定性因素。',
            kps: ['抗日战争', '党史'],
            requirement: 'understand',
          },
          {
            type: 'single',
            stem: '习近平总书记指出，理想信念就是共产党人精神上的（ ）。',
            options: ['盐', '钙', '铁', '氧'],
            correct: 'B',
            analysis:
              '习近平总书记形象地指出，理想信念就是共产党人精神上的“钙”，没有理想信念，理想信念不坚定，精神上就会“缺钙”，就会得“软骨病”。',
            kps: ['思想道德与法治'],
            requirement: 'memorize',
          },
          {
            type: 'multi',
            stem: '关于物质与意识的辩证关系，下列表述正确的有（ ）。',
            options: [
              '物质决定意识',
              '意识对物质具有能动的反作用',
              '意识可以脱离物质独立存在',
              '意识的能动作用受客观规律制约',
            ],
            correct: 'ABD',
            analysis:
              '物质决定意识，意识是物质的反映；意识对物质具有能动的反作用，但能动作用的发挥必须以尊重客观规律为前提。意识不能脱离物质独立存在。',
            kps: ['唯物论'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '关于矛盾的同一性和斗争性，下列表述正确的有（ ）。',
            options: [
              '同一性是有条件的、相对的',
              '斗争性是无条件的、绝对的',
              '二者相互联结',
              '斗争性寓于同一性之中',
            ],
            correct: 'ABCD',
            analysis:
              '矛盾同一性是有条件的、相对的，斗争性是无条件的、绝对的。同一性和斗争性相互联结，斗争性寓于同一性之中，同一性包含着斗争性。',
            kps: ['辩证法'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '关于质量互变规律，下列表述正确的有（ ）。',
            options: [
              '量变是质变的必要准备',
              '质变是量变的必然结果',
              '质变体现和巩固量变的成果',
              '量变必然立即引起质变',
            ],
            correct: 'ABC',
            analysis:
              '量变是质变的必要准备，质变是量变的必然结果，质变又为新的量变开辟道路。量变只有积累到一定程度才能引起质变，D 项错误。',
            kps: ['辩证法'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '实践的基本形式包括（ ）。',
            options: ['物质生产实践', '社会政治实践', '科学文化实践', '纯粹的思维活动'],
            correct: 'ABC',
            analysis:
              '实践的基本形式包括物质生产实践、社会政治实践和科学文化实践。物质生产实践是最基本的实践活动。纯粹的思维活动不属于实践。',
            kps: ['认识论'],
            requirement: 'memorize',
          },
          {
            type: 'multi',
            stem: '剩余价值生产的基本方法包括（ ）。',
            options: ['绝对剩余价值生产', '相对剩余价值生产', '超额剩余价值生产', '降低工人工资'],
            correct: 'ABC',
            analysis:
              '绝对剩余价值生产和相对剩余价值生产是剩余价值生产的两种基本方法。超额剩余价值是各个资本家提高劳动生产率、追逐的直接目的，属于相对剩余价值生产的范畴。降低工资是对劳动力价值的侵占，不是基本方法。',
            kps: ['剩余价值理论'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '垄断资本主义的基本经济特征包括（ ）。',
            options: [
              '生产和资本的集中发展到形成垄断',
              '金融资本和金融寡头的统治',
              '资本输出具有特别重要的意义',
              '国际垄断同盟在经济上瓜分世界',
            ],
            correct: 'ABCD',
            analysis:
              '列宁概括垄断资本主义的五个基本经济特征，除上述四项外，还包括最大资本主义大国已把世界领土瓜分完毕。',
            kps: ['垄断资本主义'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '新民主主义革命的对象是（ ）。',
            options: ['帝国主义', '封建主义', '官僚资本主义', '民族资本主义'],
            correct: 'ABC',
            analysis:
              '新民主主义革命的对象是帝国主义、封建主义和官僚资本主义。民族资本主义经济具有两重性，民族资产阶级是革命的动力之一，不是革命对象。',
            kps: ['新民主主义革命'],
            requirement: 'memorize',
          },
          {
            type: 'multi',
            stem: '中国革命道路的内容包括（ ）。',
            options: ['土地革命', '武装斗争', '农村革命根据地建设', '以城市武装起义为中心'],
            correct: 'ABC',
            analysis:
              '农村包围城市、武装夺取政权的革命道路，基本内容是土地革命、武装斗争和农村革命根据地建设，三者紧密结合。以城市为中心是照搬俄国道路的错误主张。',
            kps: ['新民主主义革命'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '关于社会主义初级阶段，下列表述正确的有（ ）。',
            options: [
              '我国已经是社会主义社会',
              '我国社会主义还处在初级阶段',
              '初级阶段是一个长期历史过程',
              '初级阶段已经结束',
            ],
            correct: 'ABC',
            analysis:
              '社会主义初级阶段包括两层含义：我国已经是社会主义社会；我国的社会主义还处在初级阶段。初级阶段是一个长期的历史过程，D 项错误。',
            kps: ['邓小平理论'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '新时代党的建设总要求包括（ ）。',
            options: [
              '以党的政治建设为统领',
              '以坚定理想信念宗旨为根基',
              '以调动全党积极性、主动性、创造性为着力点',
              '以经济建设代替党的建设',
            ],
            correct: 'ABC',
            analysis:
              '新时代党的建设总要求强调以党的政治建设为统领，以坚定理想信念宗旨为根基，以调动全党积极性、主动性、创造性为着力点，全面推进党的各项建设。D 项错误。',
            kps: ['党的建设'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '新发展理念包括（ ）。',
            options: ['创新', '协调', '绿色', '开放、共享'],
            correct: 'ABCD',
            analysis:
              '新发展理念是创新、协调、绿色、开放、共享。创新是引领发展的第一动力，协调是持续健康发展的内在要求，绿色是永续发展的必要条件，开放是国家繁荣发展的必由之路，共享是中国特色社会主义的本质要求。',
            kps: ['新发展理念'],
            requirement: 'memorize',
          },
          {
            type: 'multi',
            stem: '关于人民代表大会制度，下列表述正确的有（ ）。',
            options: [
              '是我国的根本政治制度',
              '是实现全过程人民民主的重要制度载体',
              '坚持党的领导、人民当家作主、依法治国有机统一',
              '是西方三权分立制度',
            ],
            correct: 'ABC',
            analysis:
              '人民代表大会制度是我国的根本政治制度，是实现全过程人民民主的重要制度载体。它坚持党的领导、人民当家作主、依法治国有机统一，与西方三权分立制度有本质区别。',
            kps: ['全过程人民民主', '全面依法治国'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '对待中华优秀传统文化，应当坚持（ ）。',
            options: ['创造性转化', '创新性发展', '全盘继承', '全盘否定'],
            correct: 'AB',
            analysis:
              '对待中华优秀传统文化，要坚持创造性转化、创新性发展，使其与当代文化相适应、与现代社会相协调。全盘继承和全盘否定都是错误的。',
            kps: ['文化自信'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '关于共同富裕，下列表述正确的有（ ）。',
            options: [
              '是社会主义的本质要求',
              '是中国式现代化的重要特征',
              '是全体人民共同富裕，不是少数人富裕',
              '是同步富裕、同等富裕',
            ],
            correct: 'ABC',
            analysis:
              '共同富裕是社会主义的本质要求，是中国式现代化的重要特征。共同富裕是全体人民共同富裕，不是少数人的富裕，也不是整齐划一的平均主义，不是同步富裕、同等富裕。',
            kps: ['共同富裕', '中国式现代化'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '总体国家安全观强调（ ）。',
            options: ['以人民安全为宗旨', '以政治安全为根本', '以经济安全为基础', '只重视军事安全'],
            correct: 'ABC',
            analysis:
              '总体国家安全观以人民安全为宗旨，以政治安全为根本，以经济安全为基础，以军事、科技、文化、社会安全为保障，以促进国际安全为依托。D 项片面。',
            kps: ['总体国家安全观'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '全球文明倡议倡导（ ）。',
            options: [
              '尊重世界文明多样性',
              '弘扬全人类共同价值',
              '重视文明传承和创新',
              '加强国际人文交流合作',
            ],
            correct: 'ABCD',
            analysis:
              '全球文明倡议倡导尊重世界文明多样性、弘扬全人类共同价值、重视文明传承和创新、加强国际人文交流合作，共同推动人类文明发展进步。',
            kps: ['人类命运共同体', '时政'],
            requirement: 'understand',
          },
          {
            type: 'multi',
            stem: '关于宪法和法律，下列表述正确的有（ ）。',
            options: [
              '宪法是国家的根本法',
              '坚持依法治国首先要坚持依宪治国',
              '法律面前人人平等',
              '党可以超越宪法法律',
            ],
            correct: 'ABC',
            analysis:
              '宪法是国家的根本法，具有最高的法律效力。坚持依法治国首先要坚持依宪治国，坚持依法执政首先要坚持依宪执政。任何组织和个人都不得有超越宪法法律的特权。',
            kps: ['全面依法治国', '思想道德与法治'],
            requirement: 'memorize',
          },
        ],
      },
    ],
  },
];

const DEMO_IMAGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="220" viewBox="0 0 640 220">
  <rect width="640" height="220" fill="#faf8f4"/>
  <g font-family="PingFang SC, Microsoft YaHei, sans-serif" text-anchor="middle">
    <rect x="40" y="80" width="150" height="60" rx="10" fill="#f1ece2" stroke="#b9ad97"/>
    <text x="115" y="116" font-size="18" fill="#3f3a32">生产力</text>
    <rect x="245" y="80" width="150" height="60" rx="10" fill="#f1ece2" stroke="#b9ad97"/>
    <text x="320" y="116" font-size="18" fill="#3f3a32">生产关系</text>
    <rect x="450" y="80" width="150" height="60" rx="10" fill="#f1ece2" stroke="#b9ad97"/>
    <text x="525" y="116" font-size="18" fill="#3f3a32">上层建筑</text>
    <defs><marker id="a" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L0,6 L9,3 z" fill="#8a7a5c"/></marker></defs>
    <line x1="190" y1="110" x2="240" y2="110" stroke="#8a7a5c" stroke-width="2" marker-end="url(#a)"/>
    <line x1="395" y1="110" x2="445" y2="110" stroke="#8a7a5c" stroke-width="2" marker-end="url(#a)"/>
    <text x="320" y="42" font-size="16" fill="#6b6252">社会基本矛盾示意图（演示附件）</text>
    <text x="320" y="185" font-size="13" fill="#8a8172">生产力决定生产关系，经济基础决定上层建筑</text>
  </g>
</svg>`;

/** 写入演示题库；若已有题集则默认跳过。 */
export function seedDemo(db: DB, options: SeedOptions = {}): { seeded: boolean; message: string } {
  // 演示的个人数据（解析/标注/复习记录）需要一个归属账号
  const ownerId = options.userId ?? 1;
  const existing = (db.prepare('SELECT COUNT(*) AS n FROM collections').get() as { n: number }).n;
  if (existing > 0 && !options.force) {
    return { seeded: false, message: '数据库已有题集，跳过演示数据初始化' };
  }
  if (options.force) {
    const formal = db
      .prepare('SELECT COUNT(*) AS n FROM collections WHERE is_demo = 0')
      .get() as { n: number };
    if (formal.n > 0 && process.env.ALLOW_DESTRUCTIVE_SEED !== '1') {
      throw new Error(
        '检测到正式题库（非演示题集）。为防止覆盖原书内容和个人记录，已拒绝清空；如确认要删除全部题库，请设置 ALLOW_DESTRUCTIVE_SEED=1 后重试。',
      );
    }
    db.transaction(() => {
      db.exec('DELETE FROM card_reviews');
      db.exec('DELETE FROM card_attempts');
      db.exec('DELETE FROM card_progress');
      db.exec('DELETE FROM card_favorites');
      db.exec('DELETE FROM question_favorites');
      db.exec('DELETE FROM practice_session_cards');
      db.exec('DELETE FROM study_session_shows');
      db.exec('DELETE FROM study_sessions');
      db.exec('DELETE FROM study_round_members');
      db.exec('DELETE FROM study_rounds');
      db.exec('DELETE FROM card_questions');
      db.exec('DELETE FROM card_knowledge');
      db.exec('DELETE FROM cards');
      db.exec('DELETE FROM practice_sessions');
      db.exec('DELETE FROM annotations');
      db.exec('DELETE FROM question_personal_analysis');
      db.exec('DELETE FROM analysis_edits');
      db.exec('DELETE FROM question_knowledge');
      db.exec('DELETE FROM options');
      db.exec('DELETE FROM question_versions');
      db.exec('DELETE FROM questions');
      db.exec('DELETE FROM papers');
      db.exec('DELETE FROM collections');
      db.exec('DELETE FROM knowledge_points');
      db.exec('DELETE FROM mistake_notes');
      db.exec('DELETE FROM mistake_archives');
      db.exec('DELETE FROM sqlite_sequence');
    })();
  }

  let imageUrl: string | null = null;
  if (options.attachmentsDir) {
    fs.mkdirSync(options.attachmentsDir, { recursive: true });
    fs.writeFileSync(path.join(options.attachmentsDir, 'demo-society.svg'), DEMO_IMAGE_SVG, 'utf8');
    imageUrl = '/api/attachments/demo-society.svg';
  }

  const result = db.transaction(() => {
    const kpIds = new Map<string, number>();
    const kpStmt = db.prepare(
      'INSERT INTO knowledge_points (name, category, description, created_at) VALUES (?, ?, ?, ?)',
    );
    const findKp = db.prepare('SELECT id FROM knowledge_points WHERE name = ?');
    const ensureKp = (name: string): number => {
      if (kpIds.has(name)) return kpIds.get(name)!;
      const found = findKp.get(name) as { id: number } | undefined;
      const id = found
        ? found.id
        : Number(kpStmt.run(name, CATEGORY[name] ?? '综合', '', nowIso()).lastInsertRowid);
      kpIds.set(name, id);
      return id;
    };

    const createdQuestionIds: number[] = [];
    const createdPaperIds: number[] = [];
    let questionIndex = 0;

    for (const [cIndex, collection] of COLLECTIONS.entries()) {
      const cAt = nowIso();
      const collectionId = Number(
        db
          .prepare(
            'INSERT INTO collections (name, year, publisher, description, is_demo, sort_order, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)',
          )
          .run(collection.name, 2026, '演示题库', collection.description, cIndex, cAt).lastInsertRowid,
      );
      for (const [pIndex, paper] of collection.papers.entries()) {
        const baseName = collection.name.replace(/（演示）\s*$/, '');
        const paperId = Number(
          db
            .prepare(
              `INSERT INTO papers (collection_id, year, name, full_name, sequence, default_duration_minutes, is_demo, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 40, 1, ?, ?)`,
            )
            .run(collectionId, paper.year, paper.name, `${baseName}${paper.name}`, pIndex + 1, cAt, cAt).lastInsertRowid,
        );
        createdPaperIds.push(paperId);
        paper.questions.forEach((question, index) => {
          questionIndex += 1;
          const number = index + 1;
          const score = question.type === 'single' ? 1 : 2;
          const qAt = nowIso();
          const qid = Number(
            db
              .prepare(
                `INSERT INTO questions (paper_id, number, type, stem, image_url, default_analysis, default_analysis_version,
                  score, allow_option_shuffle, study_requirement, content_type, tags, current_version, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, '[]', 1, ?, ?)`,
              )
              .run(
                paperId,
                number,
                question.type,
                question.stem,
                imageUrl && questionIndex === 5 ? imageUrl : null,
                question.analysis,
                score,
                question.allowShuffle === false ? 0 : 1,
                question.requirement ?? null,
                'knowledge',
                qAt,
                qAt,
              ).lastInsertRowid,
          );
          createdQuestionIds.push(qid);
          question.options.forEach((option, optionIndex) => {
            const label = String.fromCharCode(65 + optionIndex);
            db.prepare(
              'INSERT INTO options (question_id, label, content, is_correct, sort_order) VALUES (?, ?, ?, ?, ?)',
            ).run(qid, label, option, question.correct.includes(label) ? 1 : 0, optionIndex);
          });
          for (const kp of question.kps) {
            const kpId = ensureKp(kp);
            db.prepare(
              'INSERT OR IGNORE INTO question_knowledge (question_id, knowledge_point_id) VALUES (?, ?)',
            ).run(qid, kpId);
          }
          const snapshot = snapshotFromRow(qid, db);
          db.prepare(
            'INSERT INTO question_versions (question_id, version, snapshot, reason, created_at) VALUES (?, 1, ?, ?, ?)',
          ).run(qid, JSON.stringify(snapshot), 'seed', qAt);
        });
      }
    }

    // 演示个人解析与标注（用于验证默认解析与个人版互不覆盖、标注锚定、卡片更新提示）
    const firstQ = createdQuestionIds[0];
    const personal = '物质的唯一特性是客观实在性。注意区分：运动是物质的根本属性，客观实在性才是唯一特性。';
    const personalVersion = 1;
    db.prepare(
      'INSERT INTO question_personal_analysis (user_id, question_id, content, version, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(ownerId, firstQ, personal, personalVersion, nowIso());
    db.prepare(
      "INSERT INTO analysis_edits (question_id, content, version, action, created_at) VALUES (?, ?, ?, 'edit', ?)",
    ).run(firstQ, personal, personalVersion, nowIso());
    const block = personal;
    const quote = '客观实在性才是唯一特性';
    const start = block.indexOf(quote);
    const annotationId = Number(
      db
        .prepare(
          `INSERT INTO annotations (user_id, question_id, source, block_id, start_offset, end_offset, quote, color, note,
            content_type, study_requirement, tags, analysis_version, status, created_at, updated_at)
           VALUES (?, ?, 'personal', 'p0', ?, ?, ?, 'blue', ?, 'knowledge', 'memorize', ?, ?, 'active', ?, ?)`,
        )
        .run(
          ownerId,
          firstQ,
          start,
          start + quote.length,
          quote,
          '考试常把“根本属性”与“唯一特性”对调设置干扰项。',
          JSON.stringify(['易混']),
          personalVersion,
          nowIso(),
          nowIso(),
        ).lastInsertRowid,
    );

    const secondQ = createdQuestionIds[1];
    const defaultText = (db.prepare('SELECT default_analysis FROM questions WHERE id = ?').get(secondQ) as {
      default_analysis: string;
    }).default_analysis;
    const defaultQuote = '最突出的表现是意识能够指导实践';
    const dq = defaultText.indexOf(defaultQuote);
    if (dq >= 0) {
      db.prepare(
        `INSERT INTO annotations (user_id, question_id, source, block_id, start_offset, end_offset, quote, color, note,
          content_type, study_requirement, tags, analysis_version, status, created_at, updated_at)
         VALUES (?, ?, 'default', 'p0', ?, ?, ?, 'green', '', 'knowledge', 'understand', '[]', 1, 'active', ?, ?)`,
      ).run(ownerId, secondQ, dq, dq + defaultQuote.length, defaultQuote, nowIso(), nowIso());
    }

    // 背诵卡片：四种类型，关联考点与题目
    const q = (n: number) => createdQuestionIds[n - 1];
    const kp = (name: string) => kpIds.get(name);
    const insertCard = (
      type: string,
      title: string,
      fields: {
        front?: string;
        back?: string;
        clozeText?: string;
        compare?: unknown;
        trap?: unknown;
        sourceQuestionId?: number | null;
        sourceAnnotationId?: number | null;
        sourceKind?: string;
        requirement?: string;
        contentType?: string;
      },
      kpNames: string[],
      questionNumbers: number[],
    ) => {
      const at = nowIso();
      const sourceVersion =
        fields.sourceKind && fields.sourceKind !== 'manual' && fields.sourceQuestionId
          ? (db.prepare('SELECT version FROM question_personal_analysis WHERE question_id = ?').get(fields.sourceQuestionId) as
              | { version: number }
              | undefined)?.version ?? 1
          : null;
      const id = Number(
        db
          .prepare(
            `INSERT INTO cards (type, title, front, back, cloze_text, compare, trap, source_question_id, source_annotation_id,
              source_analysis_version, source_kind, edited, study_requirement, content_type, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
          )
          .run(
            type,
            title,
            fields.front ?? '',
            fields.back ?? '',
            fields.clozeText ?? '',
            JSON.stringify(fields.compare ?? []),
            fields.trap ? JSON.stringify(fields.trap) : null,
            fields.sourceQuestionId ?? null,
            fields.sourceAnnotationId ?? null,
            sourceVersion,
            fields.sourceKind ?? 'manual',
            fields.requirement ?? null,
            fields.contentType ?? null,
            at,
            at,
          ).lastInsertRowid,
      );
      for (const name of kpNames) {
        const kid = kp(name);
        if (kid) {
          db.prepare('INSERT OR IGNORE INTO card_knowledge (card_id, knowledge_point_id) VALUES (?, ?)').run(id, kid);
        }
      }
      for (const n of questionNumbers) {
        db.prepare('INSERT OR IGNORE INTO card_questions (card_id, question_id) VALUES (?, ?)').run(id, q(n));
      }
      return id;
    };

    insertCard(
      'qa',
      '物质与意识的辩证关系',
      {
        front: '如何理解物质与意识的辩证关系？',
        back: '物质决定意识，意识是客观存在的反映；意识对物质具有能动的反作用，能够指导人们改造世界，但必须尊重客观规律。',
        sourceQuestionId: firstQ,
        sourceAnnotationId: annotationId,
        sourceKind: 'annotation',
        requirement: 'memorize',
        contentType: 'knowledge',
      },
      ['唯物论'],
      [1],
    );
    insertCard(
      'qa',
      '新民主主义革命总路线',
      {
        front: '新民主主义革命总路线的内容是什么？',
        back: '无产阶级领导的，人民大众的，反对帝国主义、封建主义和官僚资本主义的革命。',
        requirement: 'memorize',
        contentType: 'knowledge',
      },
      ['新民主主义革命'],
      [8],
    );
    insertCard(
      'qa',
      '全过程人民民主',
      {
        front: '为什么说全过程人民民主是最广泛、最真实、最管用的民主？',
        back: '全过程人民民主具有全链条、全方位、全覆盖的特征，把选举民主与协商民主、人民民主与国家意志贯通起来，保证人民依法通过各种途径和形式管理国家事务。',
        requirement: 'understand',
        contentType: 'knowledge',
      },
      ['全过程人民民主'],
      [28],
    );
    insertCard(
      'cloze',
      '中国式现代化的五个中国特色',
      {
        clozeText:
          '中国式现代化是{{人口规模巨大}}的现代化，是{{全体人民共同富裕}}的现代化，是{{物质文明和精神文明相协调}}的现代化，是人与自然和谐共生的现代化，是走和平发展道路的现代化。',
        requirement: 'memorize',
        contentType: 'knowledge',
      },
      ['中国式现代化'],
      [27],
    );
    insertCard(
      'cloze',
      '新发展理念',
      {
        clozeText: '新发展理念是{{创新}}、{{协调}}、{{绿色}}、{{开放}}、{{共享}}。',
        requirement: 'memorize',
        contentType: 'knowledge',
      },
      ['新发展理念'],
      [26],
    );
    insertCard(
      'cloze',
      '中国革命三大法宝',
      {
        clozeText: '统一战线、{{武装斗争}}、{{党的建设}}，是中国共产党在中国革命中战胜敌人的三个法宝。',
        requirement: 'direct',
        contentType: 'knowledge',
      },
      ['新民主主义革命', '毛泽东思想'],
      [24, 25],
    );
    insertCard(
      'compare',
      '使用价值与价值',
      {
        compare: [
          { label: '使用价值', content: '物品能满足人们某种需要的属性', basis: '由具体劳动创造，是价值的物质承担者' },
          { label: '价值', content: '凝结在商品中的无差别人类劳动', basis: '由抽象劳动形成，体现商品生产者之间的社会关系' },
        ],
        requirement: 'understand',
        contentType: 'confusion',
      },
      ['马克思主义政治经济学'],
      [20],
    );
    insertCard(
      'compare',
      '绝对剩余价值与相对剩余价值',
      {
        compare: [
          { label: '绝对剩余价值', content: '必要劳动时间不变，延长工作日', basis: '提高剥削程度，以延长劳动时间为手段' },
          { label: '相对剩余价值', content: '工作日不变，缩短必要劳动时间', basis: '以全社会劳动生产率提高为前提' },
        ],
        requirement: 'understand',
        contentType: 'confusion',
      },
      ['剩余价值理论'],
      [21],
    );
    insertCard(
      'compare',
      '依法治国与以德治国',
      {
        compare: [
          { label: '依法治国', content: '依照宪法法律治理国家', basis: '法律是成文的道德，具有国家强制力' },
          { label: '以德治国', content: '发挥道德教化、引领和约束作用', basis: '道德是内心的法律，重在自律' },
        ],
        requirement: 'understand',
        contentType: 'confusion',
      },
      ['全面依法治国', '思想道德与法治'],
      [33],
    );
    insertCard(
      'trap',
      '“有用的就是真理”',
      {
        trap: {
          statement: '一种认识只要对我有用，它就是真理。',
          verdict: '错误',
          explanation: '这是实用主义真理观，用主观效用取代客观标准，否认了真理的客观性。',
          correction: '真理是主观与客观相符合的认识，实践是检验真理的唯一标准。',
        },
        requirement: 'understand',
        contentType: 'wrong_option',
      },
      ['认识论'],
      [4],
    );
    insertCard(
      'trap',
      '“中国式现代化就是西方化”',
      {
        trap: {
          statement: '中国式现代化本质上就是走西方现代化道路。',
          verdict: '错误',
          explanation: '中国式现代化既有各国现代化的共同特征，更有基于自己国情的中国特色，是走和平发展道路的现代化。',
          correction: '中国式现代化是中国共产党领导的社会主义现代化，不是西方化的翻版。',
        },
        requirement: 'understand',
        contentType: 'wrong_option',
      },
      ['中国式现代化'],
      [16],
    );
    insertCard(
      'trap',
      '生产资料所有制决定分配方式',
      {
        trap: {
          statement: '生产资料所有制关系决定产品的分配方式。',
          verdict: '正确',
          explanation: '生产关系包括生产资料所有制、人们在生产中的地位和相互关系、产品分配方式，所有制是基础，决定分配方式。',
          correction: '我国实行公有制为主体、多种所有制经济共同发展，决定按劳分配为主体、多种分配方式并存。',
        },
        requirement: 'understand',
        contentType: 'knowledge',
      },
      ['唯物史观', '社会主义市场经济'],
      [19, 26],
    );

    // 让两张卡片已经有复习记录，验证“今日到期”和间隔规则
    const dueCard = db.prepare("SELECT id FROM cards WHERE title = '新发展理念'").get() as { id: number };
    db.prepare(
      "INSERT INTO card_reviews (user_id, card_id, rating, reviewed_at, next_due_at, interval_days) VALUES (?, ?, 'good', ?, ?, 1)",
    ).run(ownerId, dueCard.id, new Date(Date.now() - 2 * 86400000).toISOString(), new Date(Date.now() - 86400000).toISOString());
    const laterCard = db.prepare("SELECT id FROM cards WHERE title = '物质与意识的辩证关系'").get() as { id: number };
    db.prepare(
      "INSERT INTO card_reviews (user_id, card_id, rating, reviewed_at, next_due_at, interval_days) VALUES (?, ?, 'good', ?, ?, 3)",
    ).run(ownerId, laterCard.id, nowIso(), new Date(Date.now() + 3 * 86400000).toISOString());

    return { seeded: true, message: `已写入演示数据：${createdPaperIds.length} 套试卷，${createdQuestionIds.length} 道题` };
  })();

  return result;
}
