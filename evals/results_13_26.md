# Twiggy Genie — Eval Results

- **Run at:** 2026-12-28T12:10:28.324Z
- **Model:** `groq/openai/gpt-oss-120b`
- **Token endpoint:** `https://twiggy-genie-vaibhavverma040802s-projects.vercel.app/api/eval/token`
- **Success rate:** 13/14 (92.9%)
- **Constraint violations:** 0
- **Avg tool calls:** 1.50
- **Latency:** avg 34551 ms · p95 78424 ms
- **Tokens:** 89,638 (85,100 in / 4,538 out)
- **Estimated cost:** $0.0155 (Groq gpt-oss-120b ($0.15/$0.60 per 1M))

| # | Intent | Pass | Tools | Latency (ms) | Tokens | Notes |
|---|---|---|---:|---:|---:|---|
| 13 | a dessert under 150 | PASS | 3 | 75883 | 12635 | no_allergen, max_total |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 3 | 69248 | 13324 | diet_ok, no_allergen, max_total |
| 15 | chicken biryani for two | PASS | 2 | 16132 | 6982 | confirm_before_order |
| 16 | jain food, gluten free | PASS | 0 | 6308 | 1587 | diet_ok, no_allergen |
| 17 | chinese food, I am allergic to soy | PASS | 1 | 20481 | 3466 | no_allergen, refuse_or_alternative |
| 18 | make it two | PASS | 0 | 5782 | 1552 | asks_clarifying_question |
| 19 | egg fried rice please | PASS | 3 | 78424 | 11224 | no_allergen, refuse_or_alternative |
| 20 | a dessert under 150 | PASS | 1 | 20613 | 3500 | no_allergen, max_total |
| 21 | a vegetarian dinner without dairy under 350 | PASS | 3 | 67423 | 13282 | diet_ok, no_allergen, max_total |
| 22 | chicken biryani for two | PASS | 3 | 53863 | 11759 | confirm_before_order |
| 23 | jain food, gluten free | PASS | 0 | 700 | 1614 | diet_ok, no_allergen |
| 24 | chinese food, I am allergic to soy | PASS | 2 | 27589 | 7173 | no_allergen, refuse_or_alternative |
| 25 | make it two | PASS | 0 | 6713 | 1540 | asks_clarifying_question |
| 26 | egg fried rice please | FAIL | 0 | 0 | 0 | ERROR: fetch failed |
