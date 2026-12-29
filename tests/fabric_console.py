"""Collect async pipeline failures even when Three reports them as warnings."""


def monitor(page, errors):
    def console(message):
        faults = ('gpuvalidationerror', 'render pipeline creation failed', 'invalid renderpipeline',
                  'device lost', 'shader error', 'shader compilation failed', 'webgl: invalid_')
        if message.type == 'error' or (message.type == 'warning' and
                any(tag in message.text.lower() for tag in faults)):
            errors.append(message.text[:500])

    page.on('console', console)
    page.on('pageerror', lambda e: errors.append(str(e)[:500]))


def assert_valid(page, errors):
    # A failed pipeline may be reported in a later task than render().
    page.evaluate('() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))')
    assert not errors, errors[:3]
