-- 001: colunas de usuarios que o banco de producao ja tem e os arquivos de esquema nao traziam.
-- Sem elas, um banco novo (instalacao do zero, ambiente de teste) quebra a Agenda e o Custo por tecnico,
-- que leem COALESCE(u.name, u.nome). Em producao a migracao e um no-op (IF NOT EXISTS).
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS ativo INTEGER DEFAULT 1;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;