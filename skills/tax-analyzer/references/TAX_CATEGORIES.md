# TAX_CATEGORIES.md

Comprehensive IRS-approved tax categories for AI-powered transaction analysis.
Reference this file when categorizing bank statement transactions.

Based on TY24 IRS guidelines.

---

## Cost of Sales Categories (COGS)

For businesses that sell physical products. These are costs directly tied to producing the product.

| Category | Description |
|----------|-------------|
| Items purchased for resale | Inventory and goods bought for resale |
| Materials & supplies used to produce a physical product | Raw materials for production |
| Small tools used to produce a physical product | Tools under $500 for production |
| Equipment purchases > $500 for production | Capital equipment for production |
| Payroll directly related to producing a product | Production labor costs |

---

## Business Expense Categories (Schedule C)

### Core Schedule C Line Items

| Category | Schedule C Line | Description |
|----------|----------------|-------------|
| Advertising | Line 8 | Marketing, ads, promotions |
| Car and Truck Expenses | Line 9 | Fuel, maintenance, insurance, tolls, mileage |
| Commissions and Fees | Line 10 | Commissions paid to non-employees |
| Contract Labor | Line 11 | 1099 contractors (collect W-9s!) |
| Depletion | Line 12 | Natural resource depletion |
| Depreciation | Line 13 | Asset depreciation (Section 179) |
| Employee Benefit Programs | Line 14 | Health plans, other benefits |
| Insurance (other than health) | Line 15 | Business liability, property, etc. |
| Interest (mortgage) | Line 16a | Business property mortgage interest |
| Interest (other) | Line 16b | Business loans, credit cards |
| Legal and Professional Services | Line 17 | Attorney, CPA, consultant fees |
| Office Expense | Line 18 | Office supplies, small equipment |
| Pension and Profit-Sharing Plans | Line 19 | Retirement plan contributions |
| Rent or Lease (vehicles, machinery, equipment) | Line 20a | Equipment leases |
| Rent or Lease (other business property) | Line 20b | Office/warehouse rent |
| Repairs and Maintenance | Line 21 | Business property repairs |
| Supplies | Line 22 | Business supplies consumed |
| Taxes and Licenses | Line 23 | Business taxes, permits, licenses |
| Travel | Line 24a | Business travel (lodging, transport) |
| Business Meals | Line 24b | 50% deductible business meals |
| Utilities | Line 25 | Electric, water, gas, internet, phone |
| Wages | Line 26 | W-2 employee wages |
| Other Expenses | Line 27a | Miscellaneous business expenses |

### Enhanced & Granular Categories

| Category | Notes |
|----------|-------|
| Accounting & bookkeeping services | CPA, bookkeeper, QuickBooks subscriptions |
| Bank and Credit Card Fees | Monthly fees, transaction fees, merchant processing |
| Continuing education | Business-related courses, certifications |
| Dues & subscriptions | Professional memberships, trade publications |
| Janitorial service | Office cleaning services |
| Postage & delivery | Shipping, stamps, courier services |
| Printing | Business cards, marketing materials |
| Rent - storage space | Storage units for business inventory/equipment |
| Security service | Business security, alarm systems |
| Web site costs | Hosting, domains, web development |
| Payroll processing fees | ADP, Gusto, payroll service fees |
| Health insurance paid for employees | Group health plans |
| Health insurance paid for owners | Self-employed health insurance deduction |
| Home Office Expenses | Business use of home (exclusive & regular use required) |
| Professional Development and Training | Conferences, workshops, professional training |
| Business Insurance (health) | Health insurance as business expense |
| Equipment Purchases | Computers, machinery, tools > $500 |
| Software and Technology | SaaS subscriptions, software licenses |
| Membership and Subscription Fees | Trade associations, professional organizations |

---

## Personal Deduction Categories (Schedule A)

| Category | Notes |
|----------|-------|
| Medical and Dental Expenses | Must exceed 7.5% of AGI threshold |
| Charitable Donations | To qualified tax-exempt organizations |
| Mortgage Interest and Points | Home mortgage interest (Form 1098) |
| State and Local Taxes (SALT) | $10,000 cap |
| Student Loan Interest | Up to $2,500 |
| Health Savings Account (HSA) Contributions | Pre-tax contributions |
| Retirement Account Contributions | IRA, 401(k) contributions |
| Moving Expenses (Military) | Active duty military only |

---

## Income Categories

| Category | Tax Form / Purpose |
|----------|-------------------|
| Sales | Gross Receipts/Sales (Schedule C, Line 1) |
| W-2 Wages and Salary | Form W-2 employment income |
| 1099-NEC Self-Employment Income | Non-employee compensation |
| 1099-MISC Miscellaneous Income | Rents, royalties, other |
| 1099-K Payment Processor Income | Stripe, PayPal, Square, Venmo |
| Rental Income | Schedule E rental property income |
| Investment Income | Dividends, capital gains, interest |
| Retirement Income | 1099-R distributions |
| Unemployment Compensation | 1099-G government payments |
| Business Income (K-1) | Partnership/S-Corp pass-through |

---

## Special Categories

| Category | Handling |
|----------|---------|
| Personal / Non-Deductible | Not deductible — categorize specifically (groceries, mortgage, owner's draw, etc.) |
| Entertainment | Generally NOT deductible for federal taxes |
| Unclassified Debits | Ambiguous transactions — require client input and receipts |

---

## Categorization Decision Guide

1. **Is it clearly personal?** → Non-Deductible (specify: "Personal Groceries", "Owner's Draw", etc.)
2. **Is it from a general retailer (Walmart, Amazon, Target)?** → Unclassified Debits (needs receipts)
3. **Is it ordinary AND necessary for the business?** → Deductible Business Expense (assign Schedule C line)
4. **Is it related to producing a product?** → Cost of Sales (COGS)
5. **Is it a deposit/credit?** → Income (identify source category)
6. **Still ambiguous?** → Yellow Flag it for client clarification
