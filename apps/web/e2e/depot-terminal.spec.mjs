import { expect, test } from '@playwright/test'

function fixture() {
  if (!process.env.TRACEABILITY_E2E_CONTAINER || !process.env.TRACEABILITY_E2E_URL) {
    throw new Error('Run npm run test:e2e to create the disposable demo stack')
  }
  return JSON.parse(process.env.TRACEABILITY_E2E_CONTAINER)
}

async function useRole(page, role) {
  const token = process.env['DEMO_' + role + '_TOKEN']
  if (!token) throw new Error('Missing disposable credential for ' + role)

  await page.getByRole('button', { name: /^(Demo access|.+ · Switch)$/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Demo access' })
  await dialog.getByLabel('Role').selectOption(role)
  await dialog.getByLabel('Demo token').fill(token)
  await dialog.getByRole('button', { name: 'Use role' }).click()
  await expect(dialog).toBeHidden()
}

async function expectCustody(page, container) {
  const custody = page.getByRole('region', { name: 'Finalized custody' })
  const current = custody.getByText('Current custodian', { exact: true })
  await expect(current.locator('following-sibling::dd[1]')).toHaveText(container.custodian)
  await expect(custody.getByText(container.owner, { exact: true })).toBeVisible()
  await expect(custody.getByText('Pending recipient', { exact: true })).toHaveCount(0)

  const entries = custody.getByRole('list', { name: 'Ordered custody history' }).getByRole('listitem')
  await expect(entries).toHaveCount(container.history.length)
  const titles = ['Container registered', 'Handover proposed', 'Handover accepted']
  for (const [index, receipt] of container.history.entries()) {
    const entry = entries.nth(index)
    await expect(entry.getByRole('heading', { name: titles[index] })).toBeVisible()
    await expect(entry.locator('code')).toHaveText([
      String(receipt.blockNumber), String(receipt.logIndex), receipt.transactionHash,
    ])
  }
}

test('a corrected depot-to-terminal trip survives reload with finalized custody intact', async ({ page }) => {
  const container = fixture()
  const detailPath = '/containers/' + container.equipmentId

  await test.step('Operations finds the finalized container by its operational number', async () => {
    await page.goto('/containers')
    const link = page.getByRole('link', { name: container.number + ' →', exact: true })
    await expect(link).toHaveAttribute('href', detailPath)
    await useRole(page, 'OPS')
    await page.getByRole('searchbox', { name: 'Container number' }).fill('  ' + container.number.toLowerCase() + '  ')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page).toHaveURL(url => url.pathname === detailPath)
    await expect(page.getByRole('heading', { name: container.number, exact: true })).toBeVisible()
    await expectCustody(page, container)
  })
})
