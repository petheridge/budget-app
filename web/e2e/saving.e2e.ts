import { expect, test, type Page } from '@playwright/test'
import { addBudget, addRow, adminApi, BASE_URL, keypad, pressKeys, setRateLimit, signIn, unique, USER } from './helpers'

// What happens when a save can't get through, or two things happen close together.

let pageErrors: string[] = []

test.beforeEach(async ({ page }) => {
  pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await signIn(page)
})

test.afterEach(() => {
  expect(pageErrors, 'errors in the page').toEqual([])
})

const problem = (page: Page) => page.getByRole('button', { name: /^Couldn’t|^Couldn't/ })
const ENTRY = '**/api/collections/entries/records/*'

test('says so when an amount or a name fails to save', async ({ page }) => {
  await addBudget(page, unique('Monthly'))
  await addRow(page, 'Add Income', 'Salary', '1', '0', '0')
  await page.route(ENTRY, (route) => (route.request().method() === 'PATCH' ? route.abort() : route.continue()))

  await page.getByRole('button', { name: 'Salary amount' }).tap()
  await pressKeys(page, '5', '5', '5')
  await keypad(page).getByRole('button', { name: 'Done' }).tap()
  await expect(problem(page)).toHaveText("Couldn't save the amount. Please try again.")
  await expect(page.getByRole('button', { name: 'Salary amount' })).toHaveText('+ £ 100.00')
  await problem(page).tap()
  await expect(problem(page)).toHaveCount(0)

  await page.getByRole('button', { name: 'Rename Salary' }).tap()
  await page.getByLabel('Name for Salary').fill('Wages')
  await page.keyboard.press('Enter')
  await expect(problem(page)).toHaveText("Couldn't save the name. Please try again.")
  await expect(page.getByRole('button', { name: 'Rename Salary' })).toBeVisible()
})

test('a value changed while a delete can still be undone is kept', async ({ page }) => {
  await addBudget(page, unique('Net worth'), 'Savings & debts')
  await addRow(page, 'Add Saving', 'ISA', '1', '0', '0')
  const value = page.getByRole('button', { name: 'ISA current value' })
  const setValue = async (...keys: string[]) => {
    await value.tap()
    await pressKeys(page, ...keys)
    await keypad(page).getByRole('button', { name: 'Done' }).tap()
  }
  await setValue('2', '0', '0')
  await expect(value).toContainText('£ 200.00')

  // Deleting the newest value puts the ISA back to £100, six seconds from now…
  await page.getByRole('button', { name: 'Options for ISA' }).tap()
  await page.getByRole('menuitem', { name: 'History' }).tap()
  await page.getByRole('button', { name: /^Delete £ 200.00 from/ }).dispatchEvent('click')
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible()
  await page.locator('header a').tap()
  await expect(value).toContainText('£ 100.00')

  // …and a new value set before then must not be overwritten by that.
  await setValue('3', '0', '0')
  await expect(value).toContainText('£ 300.00')
  await page.waitForTimeout(7000)
  await page.reload()
  await expect(value).toContainText('£ 300.00')
  await expect(value).toContainText('▲ £ 200.00 since')

  await page.getByRole('button', { name: 'Options for ISA' }).tap()
  await page.getByRole('menuitem', { name: 'History' }).tap()
  const history = page.locator('main li')
  await expect(history).toHaveCount(2)
  await expect(history.nth(0)).toContainText('£ 300.00')
  await expect(history.nth(1)).toContainText('£ 100.00')
})

test('clearing an amount and tapping away leaves it as it was', async ({ page }) => {
  await addBudget(page, unique('Monthly'))
  await addRow(page, 'Add Income', 'Salary', '1', '0', '0')
  const amount = page.getByRole('button', { name: 'Salary amount' })

  await amount.tap()
  await pressKeys(page, 'delete', 'delete', 'delete', 'delete', 'delete', 'delete')
  await page.getByText('Balance', { exact: true }).tap()
  await expect(keypad(page)).toBeHidden()
  await expect(amount).toHaveText('+ £ 100.00')

  // Done on an empty keypad too. Zero is still there to be typed.
  await amount.tap()
  await pressKeys(page, 'delete', 'delete', 'delete', 'delete', 'delete', 'delete')
  await keypad(page).getByRole('button', { name: 'Done' }).tap()
  await expect(amount).toHaveText('+ £ 100.00')
  await amount.tap()
  await pressKeys(page, '0')
  await keypad(page).getByRole('button', { name: 'Done' }).tap()
  await expect(amount).toHaveText('£ 0.00')
})

test("a saving whose history can't be written is still added, once", async ({ page }) => {
  await addBudget(page, unique('Net worth'), 'Savings & debts')
  await page.route('**/api/collections/snapshots/records', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue(),
  )
  await addRow(page, 'Add Saving', 'Bonds', '5', '0', '0')
  await expect(problem(page)).toHaveText("Couldn't add the value to its history.")
  // The row has closed rather than offering to save again, which would add it twice.
  await expect(page.getByLabel('Saving name')).toHaveCount(0)
  await page.unroute('**/api/collections/snapshots/records')
  await page.reload()
  await expect(page.locator('main li').filter({ hasText: 'Bonds' })).toHaveCount(1)
})

test('says when the app is not connected', async ({ page, context }) => {
  const notice = page.getByText('Not connected. Changes won’t be saved.')
  await expect(notice).toHaveCount(0)
  await context.setOffline(true)
  await expect(notice).toBeVisible()
  await context.setOffline(false)
  await expect(notice).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add Budget' })).toBeVisible()
})

test('limits how fast passwords can be tried', async ({ request }) => {
  await setRateLimit(true)
  try {
    const statuses: number[] = []
    for (let i = 0; i < 12; i++) {
      const response = await request.post(`${BASE_URL}/api/collections/users/auth-with-password`, {
        data: { identity: USER.email, password: 'not-the-password' },
      })
      statuses.push(response.status())
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(400))
    expect(statuses.slice(10)).toEqual([429, 429])
    // Only sign-in is limited: the app's own requests are not.
    expect((await request.get(`${BASE_URL}/api/health`)).status()).toBe(200)
  } finally {
    await setRateLimit(false)
  }
})

/** What the app sees when the phone comes back to it. */
const comeBack = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))

test('coming back with an expired sign-in asks for it again, rather than showing nothing', async ({ page }) => {
  // Its own user, whose sign-in can be ended without affecting the other tests.
  const api = await adminApi()
  const email = `${unique('expired').replace(' ', '-')}@example.com`
  const created = await api('/api/collections/users/records', 'POST', {
    email,
    password: USER.password,
    passwordConfirm: USER.password,
  })
  const { id } = (await created.json()) as { id: string }
  const name = unique('Monthly')
  await addBudget(page, name)
  await page.goto('/')
  await page.getByRole('button', { name: 'Menu', exact: true }).tap()
  await page.getByRole('menuitem', { name: 'Sign out' }).tap()
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(USER.password)
  await page.getByRole('button', { name: 'Sign in' }).tap()
  await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible()

  // Coming back renews the sign-in…
  const renewed = page.waitForResponse('**/api/collections/users/auth-refresh')
  await comeBack(page)
  expect((await renewed).status()).toBe(200)
  await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible()

  // …and once it's no longer accepted (changing the password ends it), asks for it again.
  const password = 'a-different-password'
  const ended = await api(`/api/collections/users/records/${id}`, 'PATCH', { password, passwordConfirm: password })
  expect(ended.ok).toBe(true)
  await comeBack(page)
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('says so when something added on the way out of a screen fails to save', async ({ page }) => {
  await addBudget(page, unique('Monthly'))
  await page.route('**/api/collections/*/records', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue(),
  )
  await page.getByRole('button', { name: 'Add Expense' }).tap()
  await page.keyboard.type('Council tax')
  await page.locator('header a').tap()
  await expect(problem(page)).toHaveText("Couldn't add “Council tax”. Please try again.")
  await problem(page).tap()
  await page.unroute('**/api/collections/*/records')

  // Whether the save fails at once, as above, or only after the screen has gone.
  await page.route('**/api/collections/*/records', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await new Promise((resolve) => setTimeout(resolve, 1000))
    await route.abort()
  })
  await page.locator('main li a').first().tap()
  await page.getByRole('button', { name: 'Add Expense' }).tap()
  await page.keyboard.type('Water')
  await page.locator('header a').tap()
  await expect(page.getByRole('button', { name: 'Add Budget' })).toBeVisible()
  await expect(problem(page)).toHaveText("Couldn't add “Water”. Please try again.")
  await problem(page).tap()

  // Discarding it on purpose says nothing.
  await page.getByRole('button', { name: 'Add Budget' }).tap()
  await page.getByRole('menuitem', { name: /^Budget/ }).tap()
  await page.getByLabel('New budget name').fill('Unwanted')
  await page.keyboard.press('Enter')
  await expect(page.getByText("Couldn't save. Press Return to try again.")).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).tap()
  await expect(page.getByLabel('New budget name')).toHaveCount(0)
  await expect(problem(page)).toHaveCount(0)

  // A new budget too.
  await page.getByRole('button', { name: 'Add Budget' }).tap()
  await page.getByRole('menuitem', { name: /^Budget/ }).tap()
  await page.getByLabel('New budget name').fill('Holiday')
  await page.locator('main li a').first().tap()
  await expect(problem(page)).toHaveText("Couldn't add “Holiday”. Please try again.")
})

test('a slow refresh does not put back an amount changed since it began', async ({ page }) => {
  await addBudget(page, unique('Monthly'))
  await addRow(page, 'Add Expense', 'Gas', '1', '0')
  const amount = page.getByRole('button', { name: 'Gas amount' })
  // The refresh reads the old amount, but only arrives once the new one is saved.
  let read = () => {}
  let arrive = () => {}
  const hasRead = new Promise<void>((resolve) => (read = resolve))
  const mayArrive = new Promise<void>((resolve) => (arrive = resolve))
  await page.route('**/api/collections/entries/records?*', async (route) => {
    const response = await route.fetch()
    read()
    await mayArrive
    await route.fulfill({ response })
  })
  await comeBack(page)
  await hasRead
  await amount.tap()
  await pressKeys(page, '5')
  await keypad(page).getByRole('button', { name: 'Done' }).tap()
  await expect(amount).toHaveText('- £ 5.00')

  const arrived = page.waitForResponse('**/api/collections/entries/records?*')
  arrive()
  await arrived
  await page.waitForTimeout(500)
  await expect(amount).toHaveText('- £ 5.00')
})

test('changing the kind of a budget makes a waiting delete final', async ({ page }) => {
  await addBudget(page, unique('Monthly'))
  await addRow(page, 'Add Income', 'Salary', '1', '0', '0')
  const deleteThenChange = async () => {
    await page.getByRole('button', { name: 'Options for Salary' }).tap()
    await page.getByRole('menuitem', { name: 'Delete' }).tap()
    await page.getByRole('button', { name: 'Budget menu' }).tap()
    await page.getByRole('menuitem', { name: 'Change to Savings & debts' }).tap()
  }

  // If the delete fails the entry is still there, so the kind stays as it was.
  await page.route(ENTRY, (route) => (route.request().method() === 'DELETE' ? route.abort() : route.continue()))
  await deleteThenChange()
  await expect(problem(page)).toHaveText("Couldn't delete the entry. Please try again.")
  await expect(page.getByRole('button', { name: 'Salary amount' })).toHaveText('+ £ 100.00')
  await expect(page.getByText('Balance', { exact: true })).toBeVisible()
  await problem(page).tap()
  await page.unroute(ENTRY)

  // Otherwise it can no longer be undone, which would leave income among savings and debts.
  await deleteThenChange()
  await expect(page.getByText('Net worth', { exact: true })).toBeVisible()
  await expect(page.locator('main')).toContainText('£ 0.00')
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)
})

test('sign-in only blames the password when that is the problem', async ({ page }) => {
  await page.getByRole('button', { name: 'Menu', exact: true }).tap()
  await page.getByRole('menuitem', { name: 'Sign out' }).tap()
  await page.getByLabel('Email').fill(USER.email)
  await page.getByLabel('Password').fill('not-the-password')
  const signInButton = page.getByRole('button', { name: 'Sign in' })
  await signInButton.tap()
  await expect(page.getByText('Could not sign in. Check your email and password.')).toBeVisible()

  const AUTH = '**/api/collections/users/auth-with-password*'
  await page.route(AUTH, (route) => route.abort())
  await signInButton.tap()
  await expect(page.getByText("Couldn't reach the server. Please try again.")).toBeVisible()
  await page.unroute(AUTH)

  await page.route(AUTH, (route) => route.fulfill({ status: 429, json: { status: 429, message: '', data: {} } }))
  await signInButton.tap()
  await expect(page.getByText('Too many attempts. Wait a minute, then try again.')).toBeVisible()
})
