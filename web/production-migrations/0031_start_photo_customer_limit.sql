-- Keep one authenticated customer from consuming the shared sponsored-photo pool.
-- Legacy reservations count because they may already have incurred provider charges.
CREATE TRIGGER rig_start_photo_customer_admission BEFORE INSERT ON rig_start_photo_edits
WHEN (SELECT COUNT(*) FROM rig_start_photo_attempts WHERE user_id=NEW.user_id)
   + (SELECT COUNT(*) FROM rig_start_photo_edits WHERE user_id=NEW.user_id) >= 3
BEGIN
  SELECT RAISE(IGNORE);
END;
