-- @top tb
-- @expect error
-- @why an undeclared identifier: analysis fails, on the same line in both simulators
library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  signal a, y : std_logic;
begin
  y <= a and enable;
end;
