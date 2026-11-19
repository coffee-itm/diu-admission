import type { Difficulty, SectionCode } from '@diu/domain'

// Dev seed question bank (status `approved`). Dev/test only — never loaded in production.
export interface SeedQuestion {
  section: SectionCode
  difficulty: Difficulty
  stem: string
  options: [string, string, string, string]
  correct: 0 | 1 | 2 | 3
  explanation: string
}

/** Deterministic PRNG so the seed is reproducible. */
function prng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function withDistractors(
  correct: number,
  rnd: () => number,
  spread: number,
): { options: [string, string, string, string]; correct: 0 | 1 | 2 | 3 } {
  const set = new Set<number>([correct])
  while (set.size < 4) {
    const delta = Math.max(1, Math.round(rnd() * spread))
    set.add(correct + (rnd() < 0.5 ? -delta : delta))
  }
  const values = [...set].sort(() => rnd() - 0.5)
  return {
    options: values.map(String) as [string, string, string, string],
    correct: values.indexOf(correct) as 0 | 1 | 2 | 3,
  }
}

function generated(n: number): SeedQuestion[] {
  const rnd = prng(20261118)
  const out: SeedQuestion[] = []
  const r = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1))
  for (let i = 0; i < n; i++) {
    {
      const a = r(12, 99),
        b = r(2, 9),
        c = r(2, 9)
      out.push({
        section: 'MATH',
        difficulty: 'easy',
        stem: `What is ${a} + ${b} × ${c}?`,
        ...withDistractors(a + b * c, rnd, 12),
        explanation: `Multiply first: ${b} × ${c} = ${b * c}, then add ${a}.`,
      })
    }
    {
      const p = [5, 10, 15, 20, 25, 30, 40, 60, 75][r(0, 8)]!,
        n2 = r(2, 40) * 20
      out.push({
        section: 'MATH',
        difficulty: 'medium',
        stem: `What is ${p}% of ${n2}?`,
        ...withDistractors((p * n2) / 100, rnd, 15),
        explanation: `${p}/100 × ${n2} = ${(p * n2) / 100}.`,
      })
    }
    {
      const x = r(3, 19),
        y = r(1, x - 1)
      out.push({
        section: 'MATH',
        difficulty: 'hard',
        stem: `If x + y = ${x + y} and x − y = ${x - y}, what is x × y?`,
        ...withDistractors(x * y, rnd, 20),
        explanation: `x = ${x}, y = ${y}, so x × y = ${x * y}.`,
      })
    }
    {
      const s = r(1, 30),
        d = r(2, 9)
      const seq = [0, 1, 2, 3].map((k) => s + k * d)
      out.push({
        section: 'LOGIC',
        difficulty: 'easy',
        stem: `What comes next in the series: ${seq.join(', ')}, ?`,
        ...withDistractors(s + 4 * d, rnd, 6),
        explanation: `Each term adds ${d}.`,
      })
    }
    {
      const s = r(1, 6),
        m = r(2, 3)
      const seq = [0, 1, 2, 3].map((k) => s * m ** k)
      out.push({
        section: 'LOGIC',
        difficulty: 'medium',
        stem: `What comes next in the series: ${seq.join(', ')}, ?`,
        ...withDistractors(s * m ** 4, rnd, 20),
        explanation: `Each term is multiplied by ${m}.`,
      })
    }
    {
      const s = r(2, 20),
        a = r(2, 6),
        b = r(1, 4)
      const seq = [s, s + a, s + a - b, s + 2 * a - b, s + 2 * a - 2 * b]
      out.push({
        section: 'LOGIC',
        difficulty: 'hard',
        stem: `Find the next number: ${seq.join(', ')}, ?`,
        ...withDistractors(s + 3 * a - 2 * b, rnd, 5),
        explanation: `The pattern alternates +${a} and −${b}.`,
      })
    }
  }
  return out
}

const H = (
  section: SectionCode,
  difficulty: Difficulty,
  stem: string,
  options: [string, string, string, string],
  correct: 0 | 1 | 2 | 3,
  explanation = '',
): SeedQuestion => ({ section, difficulty, stem, options, correct, explanation })

const handwritten: SeedQuestion[] = [
  H(
    'IT',
    'easy',
    'Which device is primarily used to input text into a computer?',
    ['Monitor', 'Keyboard', 'Printer', 'Speaker'],
    1,
  ),
  H(
    'IT',
    'easy',
    'What does "CPU" stand for?',
    ['Central Processing Unit', 'Computer Personal Unit', 'Central Program Utility', 'Control Processing User'],
    0,
  ),
  H('IT', 'easy', 'Which of these is a web browser?', ['Microsoft Word', 'Google Chrome', 'Adobe Photoshop', 'VLC'], 1),
  H('IT', 'easy', 'Which storage unit is the largest?', ['Kilobyte', 'Megabyte', 'Gigabyte', 'Terabyte'], 3),
  H('IT', 'medium', 'Which protocol is used to securely browse websites?', ['FTP', 'HTTP', 'HTTPS', 'SMTP'], 2),
  H(
    'IT',
    'medium',
    'What is the main purpose of an operating system?',
    ['To design graphics', 'To manage hardware and software resources', 'To browse the internet', 'To write documents'],
    1,
  ),
  H('IT', 'medium', 'Which file extension usually indicates a spreadsheet?', ['.docx', '.pptx', '.xlsx', '.mp3'], 2),
  H(
    'IT',
    'medium',
    'What does "RAM" lose when the computer is turned off?',
    ['Nothing', 'Its stored data', 'Its physical size', 'Its speed'],
    1,
  ),
  H(
    'IT',
    'medium',
    'Which of these is an example of phishing?',
    [
      'A software update from the vendor',
      'An email asking you to confirm your bank password via a link',
      'A firewall alert',
      'A backup reminder',
    ],
    1,
  ),
  H('IT', 'medium', 'What is the binary representation of the decimal number 5?', ['101', '110', '111', '100'], 0),
  H('IT', 'hard', 'Which data structure works on a First-In-First-Out basis?', ['Stack', 'Queue', 'Tree', 'Graph'], 1),
  H(
    'IT',
    'hard',
    'In networking, what does DNS translate?',
    ['IP addresses to MAC addresses', 'Domain names to IP addresses', 'Emails to web pages', 'Files to folders'],
    1,
  ),
  H(
    'IT',
    'hard',
    'Which of the following is NOT a programming language?',
    ['Python', 'Java', 'HTML5 Canvas', 'C++'],
    2,
  ),
  H('ENGLISH', 'easy', 'Choose the synonym of "happy".', ['Sad', 'Joyful', 'Angry', 'Tired'], 1),
  H('ENGLISH', 'easy', 'Choose the antonym of "ancient".', ['Old', 'Modern', 'Historic', 'Aged'], 1),
  H('ENGLISH', 'easy', 'Fill in the blank: She ___ to school every day.', ['go', 'goes', 'going', 'gone'], 1),
  H('ENGLISH', 'easy', 'Which word is a noun?', ['Quickly', 'Beautiful', 'Happiness', 'Run'], 2),
  H(
    'ENGLISH',
    'medium',
    'Choose the correctly spelled word.',
    ['Accomodate', 'Acommodate', 'Accommodate', 'Acomodate'],
    2,
  ),
  H('ENGLISH', 'medium', 'Fill in the blank: If I ___ you, I would apologise.', ['am', 'was', 'were', 'be'], 2),
  H('ENGLISH', 'medium', 'Choose the synonym of "diligent".', ['Lazy', 'Hardworking', 'Careless', 'Slow'], 1),
  H(
    'ENGLISH',
    'medium',
    'Which sentence is in the passive voice?',
    [
      'The cat chased the mouse.',
      'The mouse was chased by the cat.',
      'The cat is chasing the mouse.',
      'The cat will chase the mouse.',
    ],
    1,
  ),
  H('ENGLISH', 'medium', 'Choose the correct preposition: He is good ___ mathematics.', ['in', 'at', 'on', 'for'], 1),
  H('ENGLISH', 'medium', 'What is the plural of "criterion"?', ['Criterions', 'Criteria', 'Criterias', 'Criterium'], 1),
  H(
    'ENGLISH',
    'hard',
    'Choose the meaning of the idiom "to beat around the bush".',
    ['To garden carefully', 'To avoid the main topic', 'To win easily', 'To work hard'],
    1,
  ),
  H(
    'ENGLISH',
    'hard',
    'Identify the error: "Neither the manager nor the employees was present."',
    ['Neither', 'nor', 'was', 'present'],
    2,
  ),
  H(
    'ENGLISH',
    'hard',
    'Choose the word closest in meaning to "ubiquitous".',
    ['Rare', 'Everywhere', 'Unique', 'Hidden'],
    1,
  ),
  H(
    'BUSINESS',
    'easy',
    'What is the primary goal of most businesses?',
    ['To pay taxes', 'To earn profit', 'To hire staff', 'To advertise'],
    1,
  ),
  H(
    'BUSINESS',
    'easy',
    'Which of these is a fixed cost for a shop?',
    ['Monthly rent', 'Raw materials', 'Packaging per item', 'Sales commission'],
    0,
  ),
  H(
    'BUSINESS',
    'easy',
    'What does "revenue" mean?',
    ['Money owed to suppliers', 'Total income from sales', 'Profit after tax', 'Cost of goods'],
    1,
  ),
  H(
    'BUSINESS',
    'easy',
    'Who is an entrepreneur?',
    ['A government official', 'A person who starts and runs a business', 'A bank teller', 'A tax collector'],
    1,
  ),
  H(
    'BUSINESS',
    'medium',
    'If revenue is 500 and total costs are 350, what is the profit?',
    ['150', '850', '350', '500'],
    0,
  ),
  H(
    'BUSINESS',
    'medium',
    'Which marketing mix element relates to where a product is sold?',
    ['Product', 'Price', 'Place', 'Promotion'],
    2,
  ),
  H(
    'BUSINESS',
    'medium',
    'What is a "budget"?',
    ['A record of past sales', 'A financial plan for a period', 'A type of loan', 'A tax form'],
    1,
  ),
  H(
    'BUSINESS',
    'medium',
    'Which organization type has shareholders with limited liability?',
    ['Sole proprietorship', 'Partnership', 'Limited company', 'Cooperative without charter'],
    2,
  ),
  H(
    'BUSINESS',
    'medium',
    'Demand usually ___ when price increases (all else equal).',
    ['increases', 'decreases', 'stays the same', 'doubles'],
    1,
  ),
  H(
    'BUSINESS',
    'medium',
    'What does SWOT stand for?',
    [
      'Sales, Wages, Orders, Taxes',
      'Strengths, Weaknesses, Opportunities, Threats',
      'Systems, Work, Operations, Technology',
      'Supply, Wholesale, Output, Trade',
    ],
    1,
  ),
  H(
    'BUSINESS',
    'hard',
    'A product costs 80 to make and sells for 100. What is the profit margin on the selling price?',
    ['20%', '25%', '80%', '10%'],
    0,
  ),
  H(
    'BUSINESS',
    'hard',
    'Which financial statement shows assets, liabilities and equity at a point in time?',
    ['Income statement', 'Cash flow statement', 'Balance sheet', 'Budget report'],
    2,
  ),
  H(
    'BUSINESS',
    'hard',
    'The break-even point is reached when…',
    ['Revenue exceeds costs by 10%', 'Total revenue equals total costs', 'Fixed costs are zero', 'Sales double'],
    1,
  ),
]

export function seedQuestions(generatedPerDifficulty = 30): SeedQuestion[] {
  return [...generated(generatedPerDifficulty), ...handwritten]
}
