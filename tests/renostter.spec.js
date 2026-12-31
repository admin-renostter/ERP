import { test, expect } from '@playwright/test';

// Credenciais e endereco vem do ambiente - NUNCA escrever senha aqui.
//   E2E_BASE_URL=https://erp.renostter.com E2E_EMAIL=... E2E_PASSWORD=... npx playwright test
const API_BASE = process.env.E2E_BASE_URL || 'https://erp.renostter.com';
const LOGIN_EMAIL = process.env.E2E_EMAIL || '';
const LOGIN_PASSWORD = process.env.E2E_PASSWORD || '';
// O formulario de e-mail e senha fica na pagina de cada perfil; a pagina inicial so escolhe o tipo de acesso.
const PAGINA_LOGIN = '/login-admin.html';

test.describe('Renostter ERP - Testes E2E', () => {
  
  test.describe('Carregamento da Página', () => {
    test('Deve carregar página de login com status 200', async ({ page }) => {
      const response = await page.goto('/');
      expect(response?.status()).toBe(200);
    });

    test('Deve retornar HTML válido', async ({ page }) => {
      await page.goto('/');
      const contentType = page.context().request.headers['content-type'];
      const title = await page.title();
      expect(title).toBeTruthy();
    });

    test('Deve conter título do Renostter', async ({ page }) => {
      await page.goto('/');
      const title = await page.title();
      expect(title.toLowerCase()).toContain('renostter');
    });

    test('CSS e JS devem carregar sem erros', async ({ page }) => {
      const errors = [];
      page.on('console', msg => {
        if (msg.type() === 'error') errors.push(msg.text());
      });
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      expect(errors.length).toBe(0);
    });
  });

  test.describe('Autenticação', () => {
    test('Input de email deve estar visível', async ({ page }) => {
      await page.goto(PAGINA_LOGIN);
      const emailInput = page.locator('input[type="email"], input[name="email"]').first();
      await expect(emailInput).toBeVisible();
    });

    test('Input de senha deve estar visível', async ({ page }) => {
      await page.goto(PAGINA_LOGIN);
      const passwordInput = page.locator('input[type="password"], input[name="password"]').first();
      await expect(passwordInput).toBeVisible();
    });

    test('Botão de login deve estar presente', async ({ page }) => {
      await page.goto(PAGINA_LOGIN);
      const loginBtn = page.locator('button:has-text("login"), button:has-text("Login"), button:has-text("entrar"), button:has-text("Entrar")').first();
      await expect(loginBtn).toBeVisible();
    });

    test('Deve validar email inválido', async ({ page }) => {
      await page.goto(PAGINA_LOGIN);
      const emailInput = page.locator('input[type="email"], input[name="email"]').first();
      await emailInput.fill('email-invalido');
      const form = page.locator('form').first();
      const isInvalid = await emailInput.evaluate((el) => !el.validity.valid);
      expect(isInvalid).toBeTruthy();
    });

    test('Login com credenciais válidas deve retornar token', async ({ page }) => {
      test.skip(!LOGIN_EMAIL || !LOGIN_PASSWORD, 'defina E2E_EMAIL e E2E_PASSWORD para testar o login');
      await page.goto(PAGINA_LOGIN);
      
      const emailInput = page.locator('input[type="email"], input[name="email"]').first();
      const passwordInput = page.locator('input[type="password"], input[name="password"]').first();
      const loginBtn = page.locator('button').filter({ hasText: /login|entrar/i }).first();
      
      await emailInput.fill(LOGIN_EMAIL);
      await passwordInput.fill(LOGIN_PASSWORD);
      
      const responsePromise = page.waitForResponse(response => 
        response.url().includes('/api/auth/login') && response.status() === 200
      );
      
      await loginBtn.click();
      const response = await responsePromise;
      const body = await response.json();
      
      expect(body.token).toBeTruthy();
    });
  });

  test.describe('API Backend', () => {
    test('Endpoint /api/health deve retornar 200', async ({ request }) => {
      const response = await request.get(`${API_BASE}/api/health`);
      expect(response.status()).toBe(200);
      const json = await response.json();
      expect(json.status).toBe('ok');
    });

    test('API deve retornar JSON válido', async ({ request }) => {
      const response = await request.get(`${API_BASE}/api/health`);
      const json = await response.json();
      expect(json).toBeTruthy();
      expect(typeof json).toBe('object');
    });
  });

  test.describe('Segurança', () => {
    test('Header X-Frame-Options deve estar presente', async ({ request }) => {
      const response = await request.get(`${API_BASE}/`);
      const xFrameOptions = response.headerValue('x-frame-options');
      expect(xFrameOptions).toBeTruthy();
    });

    test('Header X-Content-Type-Options deve estar presente', async ({ request }) => {
      const response = await request.get(`${API_BASE}/`);
      const xContentType = response.headerValue('x-content-type-options');
      expect(xContentType).toBeTruthy();
    });

    test('Header X-XSS-Protection deve estar presente', async ({ request }) => {
      const response = await request.get(`${API_BASE}/`);
      const xXssProtection = response.headerValue('x-xss-protection');
      expect(xXssProtection).toBeTruthy();
    });

    test('Não deve conter erros de console', async ({ page }) => {
      const errors = [];
      page.on('console', msg => {
        if (msg.type() === 'error') errors.push(msg.text());
      });
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      expect(errors.length).toBe(0);
    });
  });

  test.describe('Performance', () => {
    test('Página deve carregar em menos de 3 segundos', async ({ page }) => {
      const startTime = Date.now();
      await page.goto('/', { waitUntil: 'networkidle' });
      const loadTime = Date.now() - startTime;
      expect(loadTime).toBeLessThan(3000);
    });

    test('Gzip compression deve estar ativo', async ({ request }) => {
      const response = await request.get(`${API_BASE}/`);
      const contentEncoding = response.headerValue('content-encoding');
      expect(contentEncoding).toContain('gzip');
    });
  });

  test.describe('Responsividade', () => {
    test('Deve carregar em viewport mobile (375x667)', async ({ page }) => {
      page.setViewportSize({ width: 375, height: 667 });
      await page.goto(PAGINA_LOGIN);
      const loginBtn = page.locator('button').filter({ hasText: /login|entrar/i }).first();
      await expect(loginBtn).toBeVisible();
    });

    test('Deve carregar em viewport tablet (768x1024)', async ({ page }) => {
      page.setViewportSize({ width: 768, height: 1024 });
      await page.goto(PAGINA_LOGIN);
      const loginBtn = page.locator('button').filter({ hasText: /login|entrar/i }).first();
      await expect(loginBtn).toBeVisible();
    });

    test('Deve carregar em viewport desktop (1920x1080)', async ({ page }) => {
      page.setViewportSize({ width: 1920, height: 1080 });
      await page.goto(PAGINA_LOGIN);
      const loginBtn = page.locator('button').filter({ hasText: /login|entrar/i }).first();
      await expect(loginBtn).toBeVisible();
    });
  });

  test.describe('Acessibilidade', () => {
    test('Inputs devem ter labels associadas', async ({ page }) => {
      await page.goto(PAGINA_LOGIN);
      const emailInput = page.locator('input[type="email"], input[name="email"]').first();
      const hasLabel = await emailInput.evaluate((el) => {
        return !!document.querySelector(`label[for="${el.id}"]`);
      });
      expect(hasLabel).toBeTruthy();
    });

    test('Deve permitir navegação por teclado', async ({ page }) => {
      await page.goto(PAGINA_LOGIN);
      await page.keyboard.press('Tab');
      const focusedElement = await page.evaluate(() => document.activeElement?.tagName);
      expect(focusedElement).toBeTruthy();
    });
  });
});
