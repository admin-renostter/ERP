import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

// Mock dos módulos
jest.mock('bcrypt');
jest.mock('jsonwebtoken');

interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
}

class AuthService {
  private jwtSecret = process.env.JWT_SECRET || 'default-secret';
  
  async login(email: string, password: string): Promise<{ token: string; user: any }> {
    // Validação de email
    if (!email.includes('@')) {
      throw new Error('Invalid email format');
    }

    // Simulação de busca no banco
    const user = {
      id: '1',
      email: email,
      name: 'Test User',
      passwordHash: await bcrypt.hash(password, 10)
    };

    // Validação de senha
    const passwordValid = await bcrypt.compare(password, user.passwordHash);
    if (!passwordValid) {
      throw new Error('Invalid password');
    }

    // Geração de token
    const token = jwt.sign(
      { id: user.id, email: user.email },
      this.jwtSecret,
      { expiresIn: '24h' }
    );

    return {
      token,
      user: { id: user.id, email: user.email, name: user.name }
    };
  }

  validateToken(token: string): { id: string; email: string } {
    try {
      const decoded = jwt.verify(token, this.jwtSecret) as { id: string; email: string };
      return decoded;
    } catch (error) {
      throw new Error('Invalid token');
    }
  }
}

describe('AuthService', () => {
  let authService: AuthService;

  beforeEach(() => {
    authService = new AuthService();
    jest.clearAllMocks();
  });

  describe('login', () => {
    it('deve retornar token com credenciais válidas', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      (jwt.sign as jest.Mock).mockReturnValue('mocked-token');

      const result = await authService.login('user@example.com', 'password123');

      expect(result.token).toBe('mocked-token');
      expect(result.user).toBeDefined();
      expect(result.user.email).toBe('user@example.com');
    });

    it('deve lançar erro com email inválido', async () => {
      await expect(
        authService.login('invalid-email', 'password123')
      ).rejects.toThrow('Invalid email format');
    });

    it('deve lançar erro com senha incorreta', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(
        authService.login('user@example.com', 'wrong-password')
      ).rejects.toThrow('Invalid password');
    });
  });

  describe('validateToken', () => {
    it('deve validar token válido', () => {
      (jwt.verify as jest.Mock).mockReturnValue({
        id: '1',
        email: 'user@example.com'
      });

      const result = authService.validateToken('valid-token');

      expect(result.id).toBe('1');
      expect(result.email).toBe('user@example.com');
    });

    it('deve lançar erro com token inválido', () => {
      (jwt.verify as jest.Mock).mockImplementation(() => {
        throw new Error('Invalid token');
      });

      expect(() => {
        authService.validateToken('invalid-token');
      }).toThrow('Invalid token');
    });
  });
});
