# Final projects

Choose one project and decide how to structure the program. All three options use the Python fundamentals taught by lesson 30. An in-memory session is enough, and you can export your work as a Python file. Use 80–120 readable lines as a rough planning guide. The rubric measures program behavior and how clearly you explain your decisions.

## Primary: Expense Analyzer
Build a CLI program with an interactive menu that can add expense (name, category, positive numeric amount), display expenses, remove a chosen expense or last expense (state choice explicitly), filter by category case-insensitively, show total/count/average/min/max, sum by category, compare against a positive budget, and exit. Define empty cases (no division by zero, clear message), invalid input (no state mutation), and no negative/zero amount. Use simple data types and functions of learner choice. No real financial data required; floats acceptable for this learning exercise with explicit 2-decimal display and tolerance, not production accounting. Budget: default or user-entered, documented.
Sample data: groceries 45 Food, bus 10 Transport, coffee 5 Food. Total 60, count 3, average 20, min 5, max 45, category Food 50 and Transport 10. With budget 100, remaining 40. Remove coffee → total 55; unknown filter → no results; empty state after removals → safe output; invalid amount abc or -3 → no entry; invalid menu choice → recover; exit terminates.
Unseen modification after completion: add filtering by minimum expense amount or add category share of total, with empty/zero protection. Learner describes what changes and writes the change independently.

## Alternative A: Music Statistics
Store track, artist and positive duration in seconds; add/list/remove tracks; search artist; total time in min/sec; average duration, longest/shortest, artist frequency and artist time summary; menu and invalid/empty handling. Data: A by Artist X 180s, B by Artist Y 120s, C by Artist X 240s → 540s/9min, avg 180s, longest C, artist X 420s/2 tracks, Y 120s/1 track. Unseen change: filter tracks longer than threshold.

## Alternative B: Inventory Manager
Store name/category/nonnegative integer quantity and positive unit price; add/list/remove/update stock; find item, group by category; total quantity, inventory value, low-stock report; handle unknown items and negative quantities; menu with exit. Sample: Tea 3×5, Coffee 2×8 → 5 units, value 31. Updating Tea to 1 → 3 units, value 21. Unseen change: category value breakdown or reorder threshold.

## Capstone rubric

The local self-assessment awards up to 100 points: 40 for the core features, 20 for boundary cases and invalid inputs, 15 for readability and decomposition, 10 for explaining the code, and 15 for implementing the change request. Aim for 80 points and verify the essential behaviors: the menu, session state, adding entries, summary, exit, and safe handling of empty or invalid input. Explain your data structure, a function, a loop, a validation rule, and a bug you fixed.
