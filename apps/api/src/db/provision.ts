import { closeConnection, connectionOf, primaryDatabase } from './client'

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`
// CREATE/DROP DATABASE não rodam em transação nem no próprio banco: usa a conexão do banco principal
const server = () => connectionOf(primaryDatabase).sql

/** Cria o banco se ainda não existe. Precisa de um usuário do Postgres com permissão CREATEDB. */
export async function createDatabase(name: string) {
  const [found] = await server()`select 1 from pg_database where datname = ${name}`
  if (found) return
  try {
    await server().unsafe(`create database ${quote(name)}`)
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === '42P04') return // outro processo criou ao mesmo tempo
    if (code === '42501') {
      throw new Error(
        `O usuário do Postgres não pode criar o banco ${name}. Rode uma vez, como administrador do Postgres: ` +
          'ALTER ROLE <usuário> CREATEDB;',
        { cause: error },
      )
    }
    throw error
  }
}

/** Apaga o banco de uma empresa: exclusão pelo painel (RN-ADM-08), criação que falhou no meio e testes. */
export async function dropDatabase(name: string) {
  if (name === primaryDatabase) throw new Error('O banco principal não pode ser apagado.')
  await closeConnection(name)
  await server().unsafe(`drop database if exists ${quote(name)} with (force)`)
}

/** O banco do DATABASE_URL não pode sumir (o sistema se conecta por ele): fica sem nenhuma tabela. */
export async function emptyPrimaryDatabase() {
  await server().begin(async (tx) => {
    await tx`drop schema public cascade`
    await tx`drop schema if exists drizzle cascade`
    await tx`create schema public`
  })
  // conexões abertas ainda têm consultas preparadas das tabelas antigas
  await closeConnection(primaryDatabase)
}
