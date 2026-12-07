-- Executado só na primeira subida do volume de desenvolvimento.
CREATE DATABASE hyperstore_test;

\connect hyperstore
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

\connect hyperstore_test
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
