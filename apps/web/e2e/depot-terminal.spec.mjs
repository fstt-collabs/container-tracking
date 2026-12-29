import { expect, test } from '@playwright/test'

const passageDate = '2025-12-15'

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
  await dialog.getByRole('combobox').selectOption(role)
  await dialog.getByLabel('Demo token').fill(token)
  await dialog.getByRole('button', { name: 'Use role' }).click()
  await expect(dialog).toBeHidden()
}

async function expectCustody(page, container) {
  const custody = page.getByRole('region', { name: 'Finalized custody' })
  const current = custody.getByText('Current custodian', { exact: true })
  await expect(current.locator('xpath=following-sibling::dd[1]')).toHaveText(container.custodian)
  await expect(custody.locator('dl').getByText(container.owner, { exact: true })).toBeVisible()
  await expect(custody.getByText('Pending recipient', { exact: true })).toHaveCount(0)

  const entries = custody.getByRole('list', { name: 'Ordered custody history' }).getByRole('listitem')
  await expect(entries).toHaveCount(container.history.length)
  const titles = ['Container registered', 'Handover proposed', 'Handover accepted']
  for (const [index, receipt] of container.history.entries()) {
    const entry = entries.nth(index)
    await expect(entry.getByRole('heading', { name: titles[index] })).toBeVisible()
    await expect(entry.locator('summary code, .receipt > p code, .receipt > .history-value code')).toHaveText([
      String(receipt.blockNumber), String(receipt.logIndex), receipt.transactionHash,
    ])
    if (index > 0) await expect(entry.locator('.receipt > div:not(.history-value) code').last()).toHaveText(container.custodian)
  }
}

async function submitForm(page, button, endpoint) {
  const [response] = await Promise.all([
    page.waitForResponse(result => result.request().method() === 'POST' &&
      new URL(result.url()).pathname === endpoint),
    page.getByRole('button', { name: button, exact: true }).click(),
  ])
  expect(response.status(), endpoint).toBe(201)
  const result = await response.json()
  if (endpoint.endsWith('/reports') || endpoint.endsWith('/corrections')) {
    const serverTime = Date.parse(response.headers().date)
    const recorded = Date.parse(result.recordedAt)
    expect(Math.abs(recorded - serverTime), 'recorded time is assigned at acceptance').toBeLessThan(10_000)
  }
  return result
}

async function fillGate(reports, action, time, evidence) {
  await reports.getByText(action, { exact: true }).click()
  await reports.getByLabel('Occurrence time').fill(time)
  await reports.getByLabel('UTC offset').fill('+01:00')
  await reports.getByLabel('Evidence reference (optional)').fill(evidence)
}

function expectReportTimes(source, report, occurred) {
  const times = source.locator('time')
  return Promise.all([
    expect(times.nth(0)).toHaveAttribute('datetime', report.occurredAt),
    expect(times.nth(0)).toHaveText(occurred),
    expect(times.nth(1)).toHaveAttribute('datetime', report.recordedAt),
    expect(times.nth(1)).toHaveText(new Date(report.recordedAt).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'),
  ])
}

function roleHeaders(role) {
  return { Authorization: 'Bearer ' + process.env['DEMO_' + role + '_TOKEN'] }
}

test('a corrected depot-to-terminal trip survives reload with finalized custody intact', async ({ page, request }) => {
  const container = fixture()
  const detailPath = '/containers/' + container.equipmentId
  const reports = page.getByRole('region', { name: 'Facility reports' })
  const timeline = reports.locator('article')
  const before = await request.get('/api' + detailPath)
  expect(before.ok()).toBe(true)
  const baseline = await before.json()
  expect(baseline).toMatchObject({ owner: container.owner, custodian: container.custodian })

  await test.step('Operations finds the finalized container by its operational number', async () => {
    await page.goto('/containers')
    const link = page.getByRole('link', { name: container.number + ' →', exact: true })
    await expect(link).toHaveAttribute('href', detailPath, { timeout: 30000 })
    await useRole(page, 'OPS')
    await page.getByRole('searchbox', { name: 'Container number' }).fill('  ' + container.number.toLowerCase() + '  ')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page).toHaveURL(url => url.pathname === detailPath)
    await expect(page.getByRole('heading', { name: container.number, exact: true })).toBeVisible()
    await expectCustody(page, container)
  })

  const trip = await test.step('Dispatch plans a road trip for that equipment ID', async () => {
    await useRole(page, 'DISPATCH')
    await reports.getByText('Plan a road trip', { exact: true }).click()
    await reports.getByLabel('Dispatch reference (optional)').fill('DSP-023')
    const created = await submitForm(page, 'Save road trip', '/api/movements')
    expect(created).toMatchObject({
      equipmentId: container.equipmentId, mode: 'road', dispatchReference: 'DSP-023',
      plannedBy: 'dispatcher', planningOrganizationId: 'pilot-dispatch',
    })
    await expect(page).toHaveURL(url => url.searchParams.get('trip') === created.id)
    await expect(timeline.getByRole('heading', { name: 'North Depot → Rail Terminal' })).toBeVisible()
    await expect(timeline.getByText('Trip #' + created.id + ' · DSP-023')).toBeVisible()
    return created
  })

  await test.step('Operations can see the route while both reports are pending', async () => {
    await useRole(page, 'OPS')
    await expect(reports.getByRole('combobox', { name: /^Road trip/ })).toHaveValue(trip.id)
    await expect(timeline.getByText('Both gate reports pending', { exact: true })).toBeVisible()
    await expect(timeline.getByText('No report yet', { exact: true })).toHaveCount(2)
    await expect(timeline.getByText('Last reported at', { exact: false })).toHaveCount(0)
  })

  const tripReportsPath = '/api/movements/' + trip.id + '/reports'
  const departure = await test.step('North Depot files gate-out for the selected trip', async () => {
    await useRole(page, 'DEPOT')
    await expect(reports.getByRole('combobox', { name: /^Road trip/ })).toHaveValue(trip.id)
    await fillGate(reports, 'Report gate-out', passageDate + 'T08:18:00', 'DEP-023-OUT')
    const filed = await submitForm(page, 'Save gate-out', tripReportsPath)
    expect(filed).toMatchObject({
      kind: 'gate_out', movementId: trip.id, facilityId: 'north-depot',
      organizationId: 'depot-org', authorId: 'depot-1', evidenceReference: 'DEP-023-OUT',
    })
    await expect(reports.getByText('Gate-out saved for trip #' + trip.id + '.')).toBeVisible()
    return filed
  })

  await test.step('Operations sees the last depot checkpoint and the missing gate-in', async () => {
    await useRole(page, 'OPS')
    await expect(timeline.getByText('Awaiting gate-in report', { exact: true })).toBeVisible()
    await expect(timeline.getByText(`Last reported at North Depot · ${passageDate} 07:18:00 UTC`)).toBeVisible()
    await expect(timeline.getByText('Current location is unknown until the next report.')).toBeVisible()
    await expect(timeline.getByText('Report #' + departure.id, { exact: true })).toBeVisible()
    await expect(timeline.getByText('No report yet', { exact: true })).toBeVisible()
    await expectCustody(page, container)
  })

  const original = await test.step('Rail Terminal records a late gate-in for the same trip', async () => {
    await useRole(page, 'TERMINAL')
    await expect(reports.getByRole('combobox', { name: /^Road trip/ })).toHaveValue(trip.id)
    await fillGate(reports, 'Report gate-in', passageDate + 'T09:14:00', 'TRM-023-IN')
    const filed = await submitForm(page, 'Save gate-in', tripReportsPath)
    expect(filed).toMatchObject({
      kind: 'gate_in', movementId: trip.id, facilityId: 'rail-terminal',
      organizationId: 'terminal-org', authorId: 'terminal-1', evidenceReference: 'TRM-023-IN',
    })
    expect(new Date(filed.occurredAt).toISOString()).toBe(passageDate + 'T08:14:00.000Z')
    expect(Date.parse(filed.recordedAt)).toBeGreaterThan(Date.parse(filed.occurredAt))
    await expect(timeline.getByText('Gate-in reported', { exact: true })).toBeVisible()
    await expect(timeline.getByText('Awaiting gate-in report', { exact: true })).toHaveCount(0)
    await expect(timeline.getByText(`Last reported at Rail Terminal · ${passageDate} 08:14:00 UTC`)).toBeVisible()
    return filed
  })

  const terminal = timeline.locator('section').filter({
    has: page.getByRole('heading', { name: 'Gate-in · Rail Terminal', exact: true }),
  })
  await test.step('Operations sees the terminal source and separate timestamps', async () => {
    await useRole(page, 'OPS')
    await expect(terminal.getByText('terminal-org · terminal-1', { exact: true })).toBeVisible()
    await expect(terminal.getByText('TRM-023-IN', { exact: true })).toBeVisible()
    await expectReportTimes(terminal, original, passageDate + ' 08:14:00 UTC')
    await expect(reports.getByText('Correct gate-in', { exact: true })).toHaveCount(0)
  })

  const correctionPath = '/api/reports/' + original.id + '/corrections'
  const correction = {
    occurredAt: passageDate + 'T09:12:00+01:00',
    evidenceReference: original.evidenceReference,
    reason: 'Checked terminal receipt',
  }
  await test.step('The API refuses a correction from Operations', async () => {
    const response = await request.post(correctionPath, { headers: roleHeaders('OPS'), data: correction })
    expect(response.status()).toBe(403)
  })

  await test.step('The depot credential cannot correct the terminal report', async () => {
    const response = await request.post(correctionPath, { headers: roleHeaders('DEPOT'), data: correction })
    expect(response.status()).toBe(403)
  })

  const revision = await test.step('A second operator at Rail Terminal corrects the effective gate-in', async () => {
    await useRole(page, 'SUPERVISOR')
    await fillGate(reports, 'Correct gate-in', passageDate + 'T09:12:00', correction.evidenceReference)
    await reports.getByLabel('Correction reason').fill(correction.reason)
    const filed = await submitForm(page, 'Save correction', correctionPath)
    expect(filed).toMatchObject({
      kind: 'gate_in', movementId: trip.id, facilityId: 'rail-terminal',
      organizationId: 'terminal-org', authorId: 'terminal-2', evidenceReference: original.evidenceReference,
      reason: correction.reason, correctsReportId: original.id,
    })
    expect(filed.id).not.toBe(original.id)
    expect(new Date(filed.occurredAt).toISOString()).toBe(passageDate + 'T08:12:00.000Z')
    expect(Date.parse(filed.recordedAt)).toBeGreaterThanOrEqual(Date.parse(original.recordedAt))
    await expect(timeline.getByText(`Last reported at Rail Terminal · ${passageDate} 08:12:00 UTC · Corrected`)).toBeVisible()
    return filed
  })

  await test.step('The original terminal report is now a stale correction target', async () => {
    const response = await request.post(correctionPath, { headers: roleHeaders('TERMINAL'), data: correction })
    expect(response.status()).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'stale_report' })

    const movementHistory = await request.get('/api' + detailPath + '/movements', { headers: roleHeaders('OPS') })
    expect(movementHistory.ok()).toBe(true)
    const history = await movementHistory.json()
    const saved = history.movements.find(movement => movement.id === trip.id)
    expect(saved).toMatchObject({
      latestReportId: revision.id, effectiveGateOutId: departure.id, effectiveGateInId: revision.id,
    })
    expect(saved.reports).toEqual([departure, original, revision])
  })

  await test.step('Reload preserves the selected trip even after a newer trip is planned', async () => {
    const response = await request.post('/api/movements', {
      headers: roleHeaders('DISPATCH'),
      data: {
        equipmentId: container.equipmentId,
        originId: 'north-depot',
        destinationId: 'rail-terminal',
        dispatchReference: 'DSP-024',
      },
    })
    expect(response.status()).toBe(201)
    const newer = await response.json()

    await page.reload()
    await expect(page).toHaveURL(url => url.pathname === detailPath && url.searchParams.get('trip') === trip.id)
    await expect(reports.getByRole('button', { name: 'Access reports' })).toBeVisible()
    await expectCustody(page, container)
    await useRole(page, 'OPS')
    await expect(reports.locator('option').first()).toHaveAttribute('value', newer.id)
    await expect(reports.getByRole('combobox', { name: /^Road trip/ })).toHaveValue(trip.id)
    await expect(timeline.getByText(`Last reported at Rail Terminal · ${passageDate} 08:12:00 UTC · Corrected`)).toBeVisible()
    await expect(terminal.getByText('Corrected', { exact: true })).toBeVisible()
    await expectReportTimes(terminal, revision, passageDate + ' 08:12:00 UTC')
  })

  await test.step('The audit trail keeps the original and effective version with their sources', async () => {
    const audit = terminal.locator('details')
    await audit.getByText('View original and revisions (2)', { exact: true }).click()
    const versions = audit.locator('section')
    await expect(versions).toHaveCount(2)
    const first = versions.nth(0)
    await expect(first.getByRole('heading')).toHaveText('Original #' + original.id)
    await expect(first.getByText('terminal-org · terminal-1', { exact: true })).toBeVisible()
    await expect(first.getByText(original.evidenceReference, { exact: true })).toBeVisible()
    await expectReportTimes(first, original, passageDate + ' 08:14:00 UTC')

    const second = versions.nth(1)
    await expect(second.getByRole('heading')).toHaveText(
      'Revision #' + revision.id + ' · corrects #' + original.id + ' · effective',
    )
    await expect(second.getByText('terminal-org · terminal-2', { exact: true })).toBeVisible()
    await expect(second.getByText(revision.evidenceReference, { exact: true })).toBeVisible()
    await expect(second.getByText(revision.reason, { exact: true })).toBeVisible()
    await expectReportTimes(second, revision, passageDate + ' 08:12:00 UTC')
  })

  await test.step('Custody retains the same owner, custodian and finalized events', async () => {
    const after = await request.get('/api' + detailPath)
    expect(after.ok()).toBe(true)
    expect(await after.json()).toEqual(baseline)

    await expectCustody(page, container)
  })
})

test('operations can recover from an unmatched container number', async ({ page }) => {
  const container = fixture()
  await page.goto('/containers')
  await expect(page.getByRole('link', { name: container.number + ' →', exact: true })).toBeVisible()
  await useRole(page, 'OPS')
  const number = page.getByRole('searchbox', { name: 'Container number' })
  const search = page.getByRole('button', { name: 'Search', exact: true })
  await number.fill('ZZZU9999999')
  await search.click()
  await expect(page.getByRole('alert')).toHaveText('No registered container matches that number.')
  await expect(page).toHaveURL(url => url.pathname === '/containers')

  await number.fill(container.number)
  await search.click()
  await expect(page).toHaveURL(url => url.pathname === '/containers/' + container.equipmentId)
})

test('dispatch plans a sea leg and the destination reports arrival and maintenance', async ({ page }) => {
  const { equipmentId } = fixture()
  await page.goto('/containers/' + equipmentId)
  await useRole(page, 'DISPATCH')
  const reports = page.getByRole('region', { name: 'Facility reports' })
  await reports.getByText('Plan a road trip', { exact: true }).click()
  await reports.getByRole('combobox', { name: 'Mode' }).selectOption('sea')
  await reports.getByRole('combobox', { name: 'Origin' }).selectOption('rail-terminal')
  await reports.getByRole('combobox', { name: 'Destination' }).selectOption('sea-terminal')
  await reports.getByRole('combobox', { name: 'Load' }).selectOption('empty')
  await reports.getByRole('textbox', { name: 'Trip reference (optional)' }).fill('SEA-07')
  const leg = await submitForm(page, 'Save sea trip', '/api/movements')
  expect(leg).toMatchObject({ mode: 'sea', loadState: 'empty', tripReference: 'SEA-07' })
  await expect(page).toHaveURL(url => url.searchParams.get('trip') === leg.id)
  await useRole(page, 'SEAPORT')
  await fillGate(reports, 'Report gate-in', '2026-12-09T09:00:00', 'SEA-IN')
  const arrival = await submitForm(page, 'Save gate-in', `/api/movements/${leg.id}/reports`)
  expect(arrival.facilityId).toBe('sea-terminal')
  await expect(reports.getByText('Gate-in saved for trip #' + leg.id + '.')).toBeVisible()
  await reports.getByText('Record milestone').click()
  await reports.getByRole('combobox', { name: 'Milestone' }).selectOption('maintenance_started')
  await reports.getByLabel('Milestone time').fill('2026-12-09T12:00:00')
  await reports.locator('[name=details]').filter({ visible: true }).fill('Check door hinges')
  const op = await submitForm(page, 'Save milestone', `/api/containers/${equipmentId}/operations`)
  expect(op).toMatchObject({ kind: 'maintenance_started', facilityId: 'sea-terminal', tripReference: 'SEA-07' })
  await page.getByRole('tab', { name: 'Operations' }).click()
  await page.getByRole('button', { name: /Maintenance started/ }).click()
  await expect(page.getByText('Check door hinges')).toBeVisible()
  await expect(page.locator('.timeline').getByText('Handover accepted')).toHaveCount(0)
})

test('quick search opens a finalized container using the keyboard', async ({ page }) => {
  const { number, equipmentId } = fixture()
  await page.goto('/?example=1')
  await expect(page.getByRole('heading', { name: 'MSCU6639870' })).toBeVisible({ timeout: 30000 })
  await page.keyboard.press('/')
  const dialog = page.getByRole('dialog', { name: 'Find a container' })
  await dialog.getByRole('combobox').fill(number.toLowerCase())
  await expect(dialog.getByRole('option', { name: new RegExp(number) })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(url => url.pathname === '/containers/' + equipmentId)
})

test('registry aligns address markers and opens the full registration record', async ({ page }) => {
  const { number, equipmentId } = fixture()
  await page.goto('/containers')
  const record = page.getByRole('button', { name: `View record for ${number}` })
  await expect(record).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  for (const width of [1366, 768, 360]) {
    await page.setViewportSize({ width, height: 800 })
    const offsets = await page.locator('.wallet-id, .registration').evaluateAll(items => {
      const center = node => {
        const { y, height } = node.getBoundingClientRect()
        return y + height / 2
      }
      return items.map(item => Math.abs(center(item.firstElementChild) - center(item.lastElementChild)))
    })
    expect(offsets.length).toBeGreaterThanOrEqual(3)
    expect(Math.max(...offsets)).toBeLessThan(1)
  }
  await record.click()
  await expect(page.getByRole('dialog').getByText(equipmentId, { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(record).toBeFocused()
})

test('registry pages follow the active filter and sort order', async ({ page }) => {
  await page.route('**/api/containers', async route => {
    const response = await route.fetch()
    const data = await response.json()
    const containers = Array.from({ length: 41 }, (_, i) => ({
      ...data.containers[0], blockNumber: i + 1, lifecycle: { held: i === 40, retired: false },
      equipmentId: '0x' + Buffer.from(`MSCU${1234500 + i}`).toString('hex').padEnd(64, '0'),
    }))
    await route.fulfill({ json: { ...data, containers } })
  })
  await page.goto('/containers')
  const pager = page.getByRole('navigation', { name: 'Registry pages' })
  await expect(page.locator('tbody tr')).toHaveCount(10)
  await pager.getByRole('button', { name: 'Last page' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.locator('tbody')).toContainText('MSCU1234540')
  await page.getByRole('button', { name: 'Block', exact: true }).click()
  await expect(pager).toContainText('Page 1 of 5')
  await expect(page.locator('tbody tr').first()).toContainText('MSCU1234540')
  await pager.getByRole('button', { name: 'Next page' }).click()
  await page.getByRole('button', { name: /On hold/ }).click()
  await expect(pager).toHaveCount(0)
  await expect(page.locator('tbody')).toContainText('MSCU1234540')
})

test('timeline pages reset on filtering and show named facilities on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('/?example=1')
  const pager = page.getByRole('navigation', { name: 'Timeline pages' })
  const events = page.locator('.event-trigger')
  await expect(events).toHaveCount(8)
  await pager.getByRole('button', { name: 'Next page' }).click()
  await expect(events).toHaveCount(2)
  await events.first().click()
  await expect(page.locator('.evidence')).toBeVisible()
  await page.getByRole('tab', { name: 'Custody' }).click()
  await expect(pager).toHaveCount(0)
  await page.getByRole('tab', { name: 'All events' }).click()
  await expect(pager).toContainText('Page 1 of 2')
  await expect(page.locator('.overview')).toContainText('Port of Valencia')
  await expect(page.locator('.overview')).toContainText('Port of Genoa')
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
})

test('mobile registry and restricted timeline keep data and access controls in reach', async ({ page }) => {
  const { number } = fixture()
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('/containers')
  const registration = page.getByRole('link', { name: number + ' →', exact: true })
  await expect(registration).toBeVisible()
  const table = page.locator('[data-slot=table-container]')
  expect(await table.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await registration.click()
  await page.getByRole('tab', { name: 'Movement' }).click()
  await page.getByRole('tabpanel').getByRole('button', { name: 'Access reports' }).click()
  await expect(page.getByRole('dialog', { name: 'Demo access' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Facility reports' }).click()
  await expect(page.getByRole('dialog', { name: 'Demo access' })).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
})

test('mobile sample allows filtering, sorting and inspecting evidence', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto('/?example=1')
  await page.getByRole('button', { name: /Vessel departed/ }).click()
  await expect(page.getByText('EIR-843')).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByRole('tab', { name: 'Custody' }).click()
  await expect(page.getByRole('button', { name: /Vessel departed/ })).toHaveCount(0)
  await page.getByText('Newest first').click()
  await expect(page.locator('.event-title').first()).toContainText('Container registered')
  await page.getByRole('link', { name: 'Journey overview' }).click()
  const overview = page.locator('#overview')
  await expect(overview).toBeInViewport()
  await expect(overview.locator('.stop').first()).toContainText(/Port of Valencia.*Gate-out.*17 Jun/)
  await expect(overview.locator('.stop').last()).toContainText(/Port of Genoa.*Gate-in.*Pending/)
})
