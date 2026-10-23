const swaggerDefinition = {
  openapi: '3.0.0',
  info: {
    title: 'Renostter ERP API',
    version: '1.0.0',
    description: 'API documentation for Renostter ERP system',
    contact: {
      name: 'Renostter',
      email: 'support@renostter.com'
    }
  },
  servers: [
    {
      url: 'http://184.107.156.130',
      description: 'Production server'
    },
    {
      url: 'http://localhost:3000',
      description: 'Development server'
    }
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'JWT Bearer token'
      }
    },
    schemas: {
      User: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            format: 'uuid'
          },
          email: {
            type: 'string',
            format: 'email'
          },
          name: {
            type: 'string'
          },
          role: {
            type: 'string',
            enum: ['admin', 'user', 'viewer'],
            default: 'user'
          },
          createdAt: {
            type: 'string',
            format: 'date-time'
          }
        },
        required: ['id', 'email', 'name']
      },
      LoginRequest: {
        type: 'object',
        properties: {
          email: {
            type: 'string',
            format: 'email',
            example: 'user@example.com'
          },
          password: {
            type: 'string',
            format: 'password',
            example: 'SecurePassword123!'
          }
        },
        required: ['email', 'password']
      },
      LoginResponse: {
        type: 'object',
        properties: {
          token: {
            type: 'string',
            description: 'JWT token for authentication'
          },
          user: {
            $ref: '#/components/schemas/User'
          }
        },
        required: ['token', 'user']
      },
      HealthResponse: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            enum: ['ok', 'error'],
            example: 'ok'
          },
          timestamp: {
            type: 'string',
            format: 'date-time'
          }
        },
        required: ['status', 'timestamp']
      },
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'string'
          },
          message: {
            type: 'string'
          },
          statusCode: {
            type: 'integer'
          }
        },
        required: ['error', 'message', 'statusCode']
      }
    }
  }
};

export default swaggerDefinition;
