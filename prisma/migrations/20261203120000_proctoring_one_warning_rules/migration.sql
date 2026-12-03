-- Proctoring rules changed in code: the window losing focus now counts as a tab switch (one warning,
-- then the assessment ends), and multiple faces get one warning before the assessment ends.
-- Settings already saved in the database keep their stored rules, so move the two rules over in
-- every cluster's settings, but only where they still hold the previous default (a value an admin
-- chose on purpose is left alone).
UPDATE "SystemSetting"
   SET "value" = jsonb_set("value", '{proctoring,eventRules,WINDOW_BLUR}', '"TAB_SWITCH"'),
       "updatedAt" = CURRENT_TIMESTAMP
 WHERE "key" LIKE 'cluster:%'
   AND "value" #>> '{proctoring,eventRules,WINDOW_BLUR}' = 'GENERAL';

UPDATE "SystemSetting"
   SET "value" = jsonb_set("value", '{proctoring,eventRules,MULTIPLE_FACES_DETECTED}', '"ONE_WARNING"'),
       "updatedAt" = CURRENT_TIMESTAMP
 WHERE "key" LIKE 'cluster:%'
   AND "value" #>> '{proctoring,eventRules,MULTIPLE_FACES_DETECTED}' = 'WARN_ONLY';
