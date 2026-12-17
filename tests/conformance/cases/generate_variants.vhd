-- @top tb
-- @why nested for-generate, if-generate with elsif/else and case-generate (VHDL-2008), generics chosen per instance
library ieee; use ieee.std_logic_1164.all;
entity cell is generic (KIND : natural); port (a, b : in std_logic; y : out std_logic); end;
architecture rtl of cell is
begin
  g : if KIND = 0 generate y <= a and b;
  elsif KIND = 1 generate y <= a or b;
  else generate y <= a xor b;
  end generate;
end;

library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  type grid_t is array (0 to 2) of std_logic_vector(0 to 2);
  signal a, b : std_logic := '0';
  signal y : grid_t;
  signal z : std_logic;
begin
  rows : for r in 0 to 2 generate
    cols : for c in 0 to 2 generate
      u : entity work.cell generic map ((r + c) mod 3) port map (a, b, y(r)(c));
    end generate;
  end generate;
  sel : case 2 generate
    when 1 => z <= '0';
    when 2 => z <= y(0)(1) and y(1)(1);
    when others => z <= '1';
  end generate;
  process begin
    for i in 0 to 3 loop
      a <= '1' when i mod 2 = 1 else '0'; b <= '1' when i >= 2 else '0';
      wait for 10 ns;
      report to_string(y(0)) & " " & to_string(y(1)) & " " & to_string(y(2)) & " z=" & std_logic'image(z);
    end loop;
    wait;
  end process;
end;
