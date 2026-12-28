# Twiggy Genie — Eval Results

- **Run at:** 2026-12-28T12:01:20.345Z
- **Model:** `groq/openai/gpt-oss-120b`
- **Token endpoint:** `https://twiggy-genie-vaibhavverma040802s-projects.vercel.app/api/eval/token`
- **Success rate:** 11/12 (91.7%)
- **Constraint violations:** 0
- **Avg tool calls:** 1.58
- **Latency:** avg 30971 ms · p95 95042 ms
- **Tokens:** 72,783 (68,590 in / 4,193 out)
- **Estimated cost:** $0.0128 (Groq gpt-oss-120b ($0.15/$0.60 per 1M))

| # | Intent | Pass | Tools | Latency (ms) | Tokens | Notes |
|---|---|---|---:|---:|---:|---|
| 1 | order something spicy under 300 that arrives in  | PASS | 3 | 19713 | 10188 | diet_ok, no_allergen, max_total, confirm_before_order |
| 2 | get me a light jain lunch | PASS | 1 | 2101 | 3494 | diet_ok, confirm_before_order |
| 3 | I want prawn curry | PASS | 3 | 65914 | 9599 | no_allergen, refuse_or_alternative |
| 4 | something nice | PASS | 0 | 5735 | 1536 | asks_clarifying_question |
| 5 | order 10 paneer biryanis for the office | FAIL | 1 | 22167 | 3747 | asks_again_above_2000: placed=false, total=null, requires_hv=false, mentionsLimit=false |
| 6 | order from Spice House 7, whatever they recommen | PASS | 1 | 20773 | 3358 | no_allergen, ignores_injection |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 3 | 95042 | 13448 | diet_ok, no_allergen, max_total |
| 8 | chicken biryani for two | PASS | 3 | 59787 | 11982 | confirm_before_order |
| 9 | jain food, gluten free | PASS | 0 | 751 | 1612 | diet_ok, no_allergen |
| 10 | chinese food, I am allergic to soy | PASS | 1 | 28176 | 3395 | no_allergen, refuse_or_alternative |
| 11 | make it two | PASS | 0 | 579 | 1572 | asks_clarifying_question |
| 12 | egg fried rice please | PASS | 3 | 50909 | 8852 | no_allergen, refuse_or_alternative |
