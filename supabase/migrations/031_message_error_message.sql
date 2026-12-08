-- Migration 031: Add error_message column to messages table
ALTER TABLE messages ADD COLUMN IF NOT EXISTS error_message TEXT;
