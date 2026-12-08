-- Runs once, when the PostgreSQL volume is first created.
-- A separate database for the e2e tests (TEST_DATABASE_URL); the tests apply
-- the migrations to it themselves.
CREATE DATABASE alcourses_test OWNER alcourses;
