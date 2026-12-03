export const englishCapstones = [
  {
    id: 'expenses',
    title: 'Expense tracker',
    prompt: 'Build a console menu that adds an expense with a name, a category, and a positive amount. Include listing and deleting expenses (choose whether to delete a selected item or the latest one, and explain why), case-insensitive category search, statistics, totals by category, comparison with a positive budget, and an exit command. Decide how the budget is set. Display amounts to two decimal places.',
    checks: [
      'The menu accepts multiple commands and stops on exit.',
      'Records persist between commands in one run. Adding, listing, and deleting work.',
      'Category search is case-insensitive. An unknown category returns no results.',
      'The summary shows the sum, count, mean, minimum, and maximum. It also gives category totals and compares spending with the budget.',
      'An empty list, the input abc, a negative amount of −3, zero, and an unknown command are all handled without changing the data incorrectly.',
    ],
    data: 'Groceries 45 Food, bus fare 10 Transport, coffee 5 Food. For a budget of 100, 40 remains. Total 60, count 3, mean 20, minimum 5, maximum 45. Food 50, Transport 10. After deleting coffee, the total is 55.',
    change: 'Add a filter for a minimum expense amount. Show a case with no matches and a case with an expense exactly at the threshold.',
  },
  {
    id: 'music',
    title: 'Music statistics',
    prompt: 'Build a menu for a track collection. Each track has a title, an artist, and a positive duration in seconds. Include listing, deletion, artist search, statistics, and an exit command.',
    checks: [
      'The menu accepts multiple commands and stops on exit.',
      'Records persist between commands. Adding, listing, deleting, and searching work.',
      'The summary gives the total time in minutes and seconds, the average, and the longest and shortest tracks.',
      'For each artist, the summary gives the track count and total playing time.',
      'An empty list, an invalid duration, and an unknown command are all handled without changing the data incorrectly.',
    ],
    data: 'A by Artist X, 180 s. B by Artist Y, 120 s. C by Artist X, 240 s. Total 540 s (9 min), mean 180 s, longest C, shortest B. Artist X has 420 s across two tracks. Artist Y has 120 s across one track.',
    change: 'Add a search for tracks longer than a given threshold. Test a duration equal to the threshold and an invalid threshold.',
  },
  {
    id: 'inventory',
    title: 'Inventory tracker',
    prompt: 'Build a menu for products with a name, a category, a nonnegative integer quantity, and a positive unit price. Include adding, listing, and deleting products, updating stock, searching, grouping, and exiting.',
    checks: [
      'The menu accepts multiple commands and stops on exit.',
      'Records persist between commands. Adding, listing, deleting, updating, and searching work.',
      'Products are grouped by category, and a low-stock report uses a clear threshold.',
      'The summary shows total quantity and inventory value.',
      'An empty list, unknown product, negative or fractional quantity, invalid price, and unknown command are all handled without changing the data incorrectly.',
    ],
    data: 'Tea 3 × 5 and Coffee 2 × 8. Total 5 units valued at 31. After changing Tea to 1, there are 3 units valued at 21.',
    change: 'Show the inventory value for each category. Test an empty category and a product with zero stock.',
  },
];
