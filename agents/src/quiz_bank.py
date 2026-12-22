"""Pure-Python deterministic offline quiz bank and payload sanitizer for Quick Quiz Dash."""

from __future__ import annotations

from typing import Any

MIN_QUIZ_COUNT = 1
MAX_QUIZ_COUNT = 12
DEFAULT_QUIZ_COUNT = 8
ALLOWED_DIFFICULTIES = {"easy", "medium", "mixed"}

_QuestionSpec = dict[str, Any]

_SCIENCE_BANK: list[_QuestionSpec] = [
    {
        "prompt": "Which planet is known as the Red Planet because of iron oxide on its surface?",
        "options": ["Venus", "Mars", "Jupiter", "Mercury"],
        "correct_index": 1,
        "explanation": "Iron oxide (rust) on Mars gives it its characteristic reddish color.",
        "difficulty": "easy",
    },
    {
        "prompt": "What gas do plants primarily absorb from the air during photosynthesis?",
        "options": ["Oxygen", "Nitrogen", "Carbon dioxide", "Hydrogen"],
        "correct_index": 2,
        "explanation": (
            "Plants take in carbon dioxide and water using sunlight to produce glucose and oxygen."
        ),
        "difficulty": "easy",
    },
    {
        "prompt": "What is the chemical symbol for gold?",
        "options": ["Ag", "Gd", "Au", "Go"],
        "correct_index": 2,
        "explanation": "Au comes from the Latin word for gold, aurum.",
        "difficulty": "easy",
    },
    {
        "prompt": "Which organelle is known as the powerhouse of a eukaryotic cell?",
        "options": ["Nucleus", "Ribosome", "Mitochondrion", "Golgi apparatus"],
        "correct_index": 2,
        "explanation": "Mitochondria generate most of the cell's supply of ATP energy.",
        "difficulty": "easy",
    },
    {
        "prompt": (
            "At standard atmospheric pressure, at what temperature Celsius does pure water boil?"
        ),
        "options": ["90 °C", "100 °C", "110 °C", "212 °C"],
        "correct_index": 1,
        "explanation": "Water boils at 100 °C (212 °F) at sea-level pressure.",
        "difficulty": "easy",
    },
    {
        "prompt": "Which force keeps planets in orbit around the Sun?",
        "options": ["Magnetism", "Friction", "Gravity", "Nuclear force"],
        "correct_index": 2,
        "explanation": (
            "Gravity provides the inward pull keeping planets along curved orbital paths."
        ),
        "difficulty": "easy",
    },
    {
        "prompt": "Roughly how long does light from the Sun take to reach Earth?",
        "options": ["8 seconds", "8 minutes", "8 hours", "8 days"],
        "correct_index": 1,
        "explanation": "Sunlight travels ~150 million km in about 8 minutes and 20 seconds.",
        "difficulty": "medium",
    },
    {
        "prompt": "What subatomic particle carries a negative electrical charge?",
        "options": ["Proton", "Neutron", "Electron", "Positron"],
        "correct_index": 2,
        "explanation": (
            "Electrons carry a -1 elementary charge, balancing the +1 charge of protons."
        ),
        "difficulty": "medium",
    },
    {
        "prompt": "Which blood cells help fight infections as part of the immune system?",
        "options": ["Red blood cells", "White blood cells", "Platelets", "Plasma"],
        "correct_index": 1,
        "explanation": "White blood cells (leukocytes) detect and neutralize pathogens.",
        "difficulty": "easy",
    },
    {
        "prompt": (
            "Which law states an object stays at rest or constant velocity unless "
            "acted on by a net force?"
        ),
        "options": ["Newton's First Law", "Ohm's Law", "Boyle's Law", "Kepler's Third Law"],
        "correct_index": 0,
        "explanation": "Newton's First Law of Motion describes inertia.",
        "difficulty": "medium",
    },
    {
        "prompt": "What part of the electromagnetic spectrum can human eyes directly detect?",
        "options": ["Ultraviolet", "Infrared", "Visible light", "Gamma rays"],
        "correct_index": 2,
        "explanation": "Human eyes respond to wavelengths roughly between 380 nm and 750 nm.",
        "difficulty": "easy",
    },
    {
        "prompt": "Which element makes up about 78% of Earth's atmosphere?",
        "options": ["Oxygen", "Nitrogen", "Argon", "Carbon dioxide"],
        "correct_index": 1,
        "explanation": "Earth's dry air is roughly 78% nitrogen and 21% oxygen.",
        "difficulty": "medium",
    },
]

_MATH_BANK: list[_QuestionSpec] = [
    {
        "prompt": "What is the value of 12 × 15?",
        "options": ["160", "175", "180", "195"],
        "correct_index": 2,
        "explanation": "12 × 10 = 120 and 12 × 5 = 60, so 120 + 60 = 180.",
        "difficulty": "easy",
    },
    {
        "prompt": "What is the sum of the interior angles of any triangle?",
        "options": ["90°", "180°", "270°", "360°"],
        "correct_index": 1,
        "explanation": ("In Euclidean geometry, a triangle's three interior angles add to 180°."),
        "difficulty": "easy",
    },
    {
        "prompt": "If 3x + 7 = 22, what is x?",
        "options": ["3", "4", "5", "6"],
        "correct_index": 2,
        "explanation": "Subtracting 7 gives 3x = 15, and dividing by 3 gives x = 5.",
        "difficulty": "easy",
    },
    {
        "prompt": "What is the only even prime number?",
        "options": ["0", "2", "4", "6"],
        "correct_index": 1,
        "explanation": (
            "2 is divisible only by 1 and itself; every larger even number is divisible by 2."
        ),
        "difficulty": "easy",
    },
    {
        "prompt": "What is the square root of 144?",
        "options": ["11", "12", "13", "14"],
        "correct_index": 1,
        "explanation": "12 × 12 = 144.",
        "difficulty": "easy",
    },
    {
        "prompt": "What is 25% of 240?",
        "options": ["48", "50", "60", "80"],
        "correct_index": 2,
        "explanation": "25% is one quarter, and 240 ÷ 4 = 60.",
        "difficulty": "easy",
    },
    {
        "prompt": "In a right triangle with legs 6 and 8, what is the length of the hypotenuse?",
        "options": ["9", "10", "12", "14"],
        "correct_index": 1,
        "explanation": "By the Pythagorean theorem, √(6² + 8²) = √(36 + 64) = √100 = 10.",
        "difficulty": "medium",
    },
    {
        "prompt": "What is the derivative of f(x) = x³ with respect to x?",
        "options": ["x²", "2x²", "3x²", "3x³"],
        "correct_index": 2,
        "explanation": "By the power rule, d/dx(x^n) = n·x^(n-1), so d/dx(x³) = 3x².",
        "difficulty": "medium",
    },
    {
        "prompt": "What is the median of the sorted numbers [4, 7, 9, 12, 18]?",
        "options": ["7", "9", "10", "12"],
        "correct_index": 1,
        "explanation": "The middle value of the 5 ordered items is 9.",
        "difficulty": "easy",
    },
    {
        "prompt": "What is log₁₀(1000)?",
        "options": ["2", "3", "4", "10"],
        "correct_index": 1,
        "explanation": "Since 10³ = 1000, log₁₀(1000) = 3.",
        "difficulty": "medium",
    },
    {
        "prompt": "What is the circumference formula for a circle of radius r?",
        "options": ["πr²", "2πr", "πr", "4πr²"],
        "correct_index": 1,
        "explanation": "Circumference is 2πr, while area is πr².",
        "difficulty": "easy",
    },
    {
        "prompt": "For a square matrix A, an eigenvector v satisfies Av = λv. What is λ called?",
        "options": ["Determinant", "Rank", "Eigenvalue", "Trace"],
        "correct_index": 2,
        "explanation": "The scalar λ scaling the eigenvector v is the eigenvalue.",
        "difficulty": "medium",
    },
]

_HISTORY_BANK: list[_QuestionSpec] = [
    {
        "prompt": "Which ancient civilization built the pyramids at Giza?",
        "options": ["Mesopotamia", "Ancient Egypt", "Indus Valley", "Ancient Greece"],
        "correct_index": 1,
        "explanation": (
            "The Giza pyramid complex was built during Egypt's Old Kingdom around 2500 BCE."
        ),
        "difficulty": "easy",
    },
    {
        "prompt": "Who invented the movable-type printing press in Europe around 1440?",
        "options": ["Galileo Galilei", "Johannes Gutenberg", "Leonardo da Vinci", "Isaac Newton"],
        "correct_index": 1,
        "explanation": (
            "Johannes Gutenberg's movable-type press sparked a revolution in book printing."
        ),
        "difficulty": "easy",
    },
    {
        "prompt": "In which year did Apollo 11 first land humans on the Moon?",
        "options": ["1965", "1969", "1972", "1975"],
        "correct_index": 1,
        "explanation": "Apollo 11 landed on the Moon on July 20, 1969.",
        "difficulty": "easy",
    },
    {
        "prompt": "Which trade network famously connected East Asia and the Mediterranean world?",
        "options": ["Amber Trail", "Silk Road", "Spice Strait", "Hanseatic Ring"],
        "correct_index": 1,
        "explanation": "The Silk Road carried silk, paper, spices, and ideas across Eurasia.",
        "difficulty": "easy",
    },
    {
        "prompt": "In which city did the European Renaissance notably begin in the 14th century?",
        "options": ["Florence", "London", "Vienna", "Madrid"],
        "correct_index": 0,
        "explanation": (
            "Florence became the early heart of Renaissance art, architecture, and humanism."
        ),
        "difficulty": "medium",
    },
    {
        "prompt": "Who was the first woman to win a Nobel Prize?",
        "options": ["Rosalind Franklin", "Ada Lovelace", "Marie Curie", "Florence Nightingale"],
        "correct_index": 2,
        "explanation": (
            "Marie Curie shared the 1903 Nobel Prize in Physics and won Chemistry in 1911."
        ),
        "difficulty": "easy",
    },
    {
        "prompt": "Which document signed in 1215 limited the power of the English monarch?",
        "options": ["Treaty of Versailles", "Magna Carta", "Bill of Rights", "Edict of Nantes"],
        "correct_index": 1,
        "explanation": "Magna Carta established early limits on royal authority under King John.",
        "difficulty": "medium",
    },
    {
        "prompt": "Which ancient wonder stood in the harbor of Alexandria, Egypt?",
        "options": [
            "Hanging Gardens",
            "Colossus of Rhodes",
            "Great Lighthouse",
            "Temple of Artemis",
        ],
        "correct_index": 2,
        "explanation": (
            "The Pharos (Great Lighthouse) of Alexandria guided sailors into port for centuries."
        ),
        "difficulty": "medium",
    },
    {
        "prompt": "Which empire built Machu Picchu high in the Andes mountains?",
        "options": ["Aztec", "Maya", "Inca", "Olmec"],
        "correct_index": 2,
        "explanation": "Machu Picchu was a 15th-century Inca citadel in modern-day Peru.",
        "difficulty": "easy",
    },
    {
        "prompt": "What event in 1760s Britain marked the shift to mechanized factory production?",
        "options": ["Bronze Age", "Industrial Revolution", "Reformation", "Age of Sail"],
        "correct_index": 1,
        "explanation": (
            "The Industrial Revolution introduced steam power and mechanized textile mills."
        ),
        "difficulty": "easy",
    },
    {
        "prompt": (
            "Which Indian mathematician made groundbreaking contributions to infinite series "
            "and number theory in the early 1900s?"
        ),
        "options": ["Aryabhata", "Srinivasa Ramanujan", "C. V. Raman", "Brahmagupta"],
        "correct_index": 1,
        "explanation": (
            "Srinivasa Ramanujan produced thousands of original results in analysis "
            "and number theory."
        ),
        "difficulty": "medium",
    },
    {
        "prompt": (
            "Which ship set sail across the Atlantic in 1620 carrying the Pilgrims "
            "to North America?"
        ),
        "options": ["Santa Maria", "Mayflower", "Endeavour", "Beagle"],
        "correct_index": 1,
        "explanation": (
            "The Mayflower carried settlers from Plymouth, England, to Cape Cod in 1620."
        ),
        "difficulty": "easy",
    },
]

_CS_BANK: list[_QuestionSpec] = [
    {
        "prompt": ("What is the average-case time complexity of binary search on a sorted array?"),
        "options": ["O(1)", "O(log n)", "O(n)", "O(n log n)"],
        "correct_index": 1,
        "explanation": "Binary search halves the remaining search interval at every comparison.",
        "difficulty": "easy",
    },
    {
        "prompt": "Which data structure follows the Last-In, First-Out (LIFO) order?",
        "options": ["Queue", "Stack", "Heap", "Hash table"],
        "correct_index": 1,
        "explanation": "A stack pops the most recently pushed item first.",
        "difficulty": "easy",
    },
    {
        "prompt": "In HTTP, which status code means a request succeeded normally?",
        "options": ["200 OK", "301 Moved", "404 Not Found", "500 Error"],
        "correct_index": 0,
        "explanation": "200 OK is the standard success response for completed HTTP requests.",
        "difficulty": "easy",
    },
    {
        "prompt": "In Python, which keyword defines an anonymous single-expression function?",
        "options": ["def", "func", "lambda", "yield"],
        "correct_index": 2,
        "explanation": "`lambda x: x + 1` creates a compact inline function object.",
        "difficulty": "easy",
    },
    {
        "prompt": "What does CPU stand for in computer hardware?",
        "options": [
            "Central Processing Unit",
            "Core Program Utility",
            "Computer Power Unit",
            "Central Peripheral Bus",
        ],
        "correct_index": 0,
        "explanation": "The Central Processing Unit executes program instructions.",
        "difficulty": "easy",
    },
    {
        "prompt": (
            "Which traversal visits a binary tree's left subtree, root, and then right subtree?"
        ),
        "options": ["Pre-order", "In-order", "Post-order", "Level-order"],
        "correct_index": 1,
        "explanation": (
            "In-order traversal visits Left -> Node -> Right, yielding sorted keys in a BST."
        ),
        "difficulty": "medium",
    },
    {
        "prompt": "Which base number system uses only the digits 0 and 1?",
        "options": ["Decimal", "Octal", "Binary", "Hexadecimal"],
        "correct_index": 2,
        "explanation": "Binary (base 2) represents values using bits 0 and 1.",
        "difficulty": "easy",
    },
    {
        "prompt": (
            "In Git, which command downloads remote commits without merging them into your branch?"
        ),
        "options": ["git pull", "git fetch", "git commit", "git rebase"],
        "correct_index": 1,
        "explanation": (
            "`git fetch` updates remote-tracking branches without changing your working branch."
        ),
        "difficulty": "medium",
    },
    {
        "prompt": "How many bits make up one byte?",
        "options": ["4", "8", "16", "32"],
        "correct_index": 1,
        "explanation": "One standard byte consists of 8 bits.",
        "difficulty": "easy",
    },
    {
        "prompt": "Which SQL clause filters rows returned by a SELECT query?",
        "options": ["ORDER BY", "GROUP BY", "WHERE", "INSERT"],
        "correct_index": 2,
        "explanation": "The WHERE clause specifies conditions that each returned row must satisfy.",
        "difficulty": "easy",
    },
    {
        "prompt": "What is the expected lookup time in a well-sized hash table?",
        "options": ["O(1)", "O(log n)", "O(n)", "O(n²)"],
        "correct_index": 0,
        "explanation": (
            "Hash functions map keys directly to buckets for constant average-time lookup."
        ),
        "difficulty": "medium",
    },
    {
        "prompt": "Which protocol encrypts web traffic between your browser and a server?",
        "options": ["FTP", "TLS / HTTPS", "ICMP", "ARP"],
        "correct_index": 1,
        "explanation": "HTTPS wraps HTTP inside TLS encryption to protect data in transit.",
        "difficulty": "medium",
    },
]

_GENERAL_BANK: list[_QuestionSpec] = [
    {
        "prompt": "Which technique alternates focused 25-minute study blocks with 5-minute breaks?",
        "options": ["Pareto Rule", "Pomodoro Technique", "Feynman Loop", "Leitner Box"],
        "correct_index": 1,
        "explanation": (
            "Francesco Cirillo named the Pomodoro Technique after a tomato kitchen timer."
        ),
        "difficulty": "easy",
    },
    {
        "prompt": "What is the largest ocean on Earth?",
        "options": ["Atlantic Ocean", "Indian Ocean", "Pacific Ocean", "Arctic Ocean"],
        "correct_index": 2,
        "explanation": "The Pacific Ocean covers roughly a third of Earth's surface.",
        "difficulty": "easy",
    },
    {
        "prompt": (
            "Which study method strengthens memory by quizzing yourself instead of re-reading?"
        ),
        "options": ["Active recall", "Highlighting only", "Speed skimming", "Passive copying"],
        "correct_index": 0,
        "explanation": (
            "Active recall forces your brain to retrieve facts, reinforcing neural pathways."
        ),
        "difficulty": "easy",
    },
    {
        "prompt": "How many continents are commonly recognized on Earth?",
        "options": ["5", "6", "7", "8"],
        "correct_index": 2,
        "explanation": (
            "Asia, Africa, North America, South America, Antarctica, Europe, and Australia."
        ),
        "difficulty": "easy",
    },
    {
        "prompt": "Which musical instrument has 88 standard keys?",
        "options": ["Violin", "Flute", "Piano", "Cello"],
        "correct_index": 2,
        "explanation": "A standard full-size piano has 52 white keys and 36 black keys (88 total).",
        "difficulty": "easy",
    },
    {
        "prompt": "Which country is home to Mount Fuji?",
        "options": ["South Korea", "Japan", "China", "Nepal"],
        "correct_index": 1,
        "explanation": "Mount Fuji is Japan's tallest mountain, located southwest of Tokyo.",
        "difficulty": "easy",
    },
    {
        "prompt": "What does spacing study reviews over several days instead of cramming do?",
        "options": [
            "Reduces long-term retention",
            "Improves long-term memory consolidation",
            "Only works for art",
            "Requires zero sleep",
        ],
        "correct_index": 1,
        "explanation": (
            "Spaced repetition leverages sleep and memory consolidation for durable recall."
        ),
        "difficulty": "medium",
    },
    {
        "prompt": "Which primary colors are traditionally used in additive RGB screen light?",
        "options": [
            "Red, Yellow, Blue",
            "Red, Green, Blue",
            "Cyan, Magenta, Yellow",
            "Orange, Purple, Green",
        ],
        "correct_index": 1,
        "explanation": (
            "Digital screens mix Red, Green, and Blue light to create millions of colors."
        ),
        "difficulty": "medium",
    },
    {
        "prompt": "Which river flows through Cairo, Egypt?",
        "options": ["Amazon", "Danube", "Nile", "Thames"],
        "correct_index": 2,
        "explanation": "Cairo sits near the Nile Delta in northeastern Egypt.",
        "difficulty": "easy",
    },
    {
        "prompt": "How many minutes are in 2 hours and 15 minutes?",
        "options": ["125", "130", "135", "145"],
        "correct_index": 2,
        "explanation": "2 × 60 + 15 = 135 minutes.",
        "difficulty": "easy",
    },
    {
        "prompt": "Which organ in the human body produces insulin?",
        "options": ["Liver", "Pancreas", "Kidney", "Spleen"],
        "correct_index": 1,
        "explanation": "Beta cells in the pancreas produce insulin to regulate blood glucose.",
        "difficulty": "medium",
    },
    {
        "prompt": "In chess, which piece can move only diagonally?",
        "options": ["Rook", "Knight", "Bishop", "Queen"],
        "correct_index": 2,
        "explanation": "Bishops glide diagonally across squares of their starting color.",
        "difficulty": "easy",
    },
]

QUIZ_DOMAIN_BANKS: dict[str, list[_QuestionSpec]] = {
    "science": _SCIENCE_BANK,
    "math": _MATH_BANK,
    "history": _HISTORY_BANK,
    "cs": _CS_BANK,
    "general": _GENERAL_BANK,
}

_TOPIC_KEYWORDS: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "science",
        (
            "science",
            "physics",
            "chem",
            "bio",
            "space",
            "planet",
            "astro",
            "cell",
            "energy",
            "atom",
            "earth",
            "thermo",
            "nature",
        ),
    ),
    (
        "math",
        (
            "math",
            "algebra",
            "calc",
            "geom",
            "trig",
            "probab",
            "stat",
            "eigen",
            "linear",
            "number",
            "equation",
            "fraction",
        ),
    ),
    (
        "history",
        (
            "history",
            "ancient",
            "rome",
            "egypt",
            "war",
            "renaissance",
            "empire",
            "revolution",
            "civilization",
            "world",
        ),
    ),
    (
        "cs",
        (
            "cs",
            "computer",
            "code",
            "coding",
            "program",
            "python",
            "java",
            "algo",
            "data struct",
            "web",
            "software",
            "sql",
            "ai",
            "machine learning",
            "network",
        ),
    ),
)


def normalize_quiz_topic(topic: Any) -> str:
    """Normalize a requested topic string to a clean, bounded label."""
    text = str(topic or "").strip()
    if not text:
        return "General Knowledge"
    return text[:80]


def clamp_quiz_count(count: Any) -> int:
    """Clamp requested question count to [1, 12], ignoring non-int/bool inputs."""
    if isinstance(count, bool) or not isinstance(count, int):
        return DEFAULT_QUIZ_COUNT
    return max(MIN_QUIZ_COUNT, min(MAX_QUIZ_COUNT, count))


def normalize_quiz_difficulty(difficulty: Any) -> str:
    """Normalize quiz difficulty to easy | medium | mixed."""
    text = str(difficulty or "").strip().lower()
    return text if text in ALLOWED_DIFFICULTIES else "mixed"


def _match_domain(topic: str) -> str:
    lowered = topic.lower()
    for domain, keywords in _TOPIC_KEYWORDS:
        if any(kw in lowered for kw in keywords):
            return domain
    return "general"


def build_offline_quiz_questions(
    topic: str,
    count: int = DEFAULT_QUIZ_COUNT,
    difficulty: str = "mixed",
) -> list[dict[str, Any]]:
    """Build deterministic schema-valid offline trivia questions for any topic."""
    clean_topic = normalize_quiz_topic(topic)
    clamped = clamp_quiz_count(count)
    diff = normalize_quiz_difficulty(difficulty)
    domain = _match_domain(clean_topic)

    primary = QUIZ_DOMAIN_BANKS[domain]
    pool: list[_QuestionSpec] = []
    if diff in {"easy", "medium"}:
        matching = [q for q in primary if q.get("difficulty") == diff]
        others = [q for q in primary if q.get("difficulty") != diff]
        pool.extend(matching)
        pool.extend(others)
    else:
        pool.extend(primary)

    # Top up from general bank if an exotic custom slice ever had fewer items.
    for fallback_domain in ("general", "science", "math", "cs", "history"):
        if len(pool) >= clamped:
            break
        if fallback_domain != domain:
            pool.extend(QUIZ_DOMAIN_BANKS[fallback_domain])

    questions: list[dict[str, Any]] = []
    for idx, spec in enumerate(pool[:clamped], start=1):
        opts = [str(opt) for opt in spec["options"]]
        orig_idx = int(spec["correct_index"])
        # Rotate options deterministically so A/B/C/D correct answers stay balanced offline.
        target_idx = (idx - 1) % len(opts)
        shift = (orig_idx - target_idx) % len(opts)
        rotated_opts = opts[shift:] + opts[:shift]
        questions.append(
            {
                "id": f"q_{idx:02d}",
                "prompt": str(spec["prompt"]),
                "options": rotated_opts,
                "correct_index": target_idx,
                "explanation": str(spec["explanation"]),
            }
        )
    return questions


def _next_unique_id(seen_ids: set[str]) -> str:
    """Return the next unused sequential question ID (`q_01`, `q_02`, ...)."""
    idx = 1
    while True:
        candidate = f"q_{idx:02d}"
        if candidate not in seen_ids:
            seen_ids.add(candidate)
            return candidate
        idx += 1


def sanitize_quiz_payload(
    raw: Any,
    *,
    topic: str,
    count: int,
    difficulty: str,
    is_mock: bool,
) -> dict[str, Any]:
    """Validate and repair raw LLM/mock quiz JSON into contract-compliant output."""
    clean_topic = normalize_quiz_topic(topic)
    clamped = clamp_quiz_count(count)
    diff = normalize_quiz_difficulty(difficulty)

    candidates: list[Any] = []
    if isinstance(raw, dict):
        raw_questions = raw.get("questions")
        if isinstance(raw_questions, list):
            candidates = raw_questions

    valid_questions: list[dict[str, Any]] = []
    seen_prompts: set[str] = set()
    seen_ids: set[str] = set()
    for item in candidates:
        if not isinstance(item, dict):
            continue
        prompt = str(item.get("prompt") or "").strip()
        raw_options = item.get("options")
        raw_index = item.get("correct_index")
        if (
            not prompt
            or not isinstance(raw_options, list)
            or isinstance(raw_index, bool)
            or not isinstance(raw_index, int)
        ):
            continue
        if not (3 <= len(raw_options) <= 4):
            continue
        options = [opt.strip() for opt in raw_options if isinstance(opt, str) and opt.strip()]
        # Reject blank/non-string entries rather than shifting subsequent answer indices.
        if len(options) != len(raw_options):
            continue
        if len({opt.casefold() for opt in options}) != len(options):
            continue
        if not (0 <= raw_index < len(options)):
            continue
        prompt_key = prompt.casefold()
        if prompt_key in seen_prompts:
            continue
        seen_prompts.add(prompt_key)

        explanation = str(item.get("explanation") or "").strip()
        if not explanation:
            explanation = f"The correct answer is {options[raw_index]}."
        raw_id = str(item.get("id") or "").strip()
        if raw_id and raw_id not in seen_ids:
            seen_ids.add(raw_id)
            q_id = raw_id
        else:
            q_id = _next_unique_id(seen_ids)
        valid_questions.append(
            {
                "id": q_id,
                "prompt": prompt,
                "options": options,
                "correct_index": raw_index,
                "explanation": explanation,
            }
        )
        if len(valid_questions) >= clamped:
            break

    if not valid_questions:
        return {
            "topic": clean_topic,
            "source": "mock" if is_mock else "fallback",
            "questions": build_offline_quiz_questions(clean_topic, clamped, diff),
        }

    padded = False
    if len(valid_questions) < clamped:
        bank_fill = build_offline_quiz_questions(clean_topic, MAX_QUIZ_COUNT, diff)
        for fill in bank_fill:
            if len(valid_questions) >= clamped:
                break
            key = fill["prompt"].casefold()
            if key in seen_prompts:
                continue
            seen_prompts.add(key)
            valid_questions.append(
                {
                    "id": _next_unique_id(seen_ids),
                    "prompt": fill["prompt"],
                    "options": fill["options"],
                    "correct_index": fill["correct_index"],
                    "explanation": fill["explanation"],
                }
            )
            padded = True

    source = "mock" if is_mock else ("fallback" if padded else "llm")
    return {
        "topic": clean_topic,
        "source": source,
        "questions": valid_questions,
    }
