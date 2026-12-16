library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity sub is port (a : in std_logic; y : out std_logic); end;
architecture r of sub is signal inner : std_logic; begin inner <= not a; y <= inner; end;
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity types is end;
architecture a of types is
  type state_t is (idle, busy, done);
  type rec_t is record f1 : std_logic; f2 : integer; end record;
  signal st : state_t := idle;
  signal b : boolean := false;
  signal i : integer := -3;
  signal n : natural := 0;
  signal sl : std_logic := 'U';
  signal v : std_logic_vector(7 downto 0) := (others => 'Z');
  signal u : unsigned(3 downto 0) := "0001";
  signal bt : bit := '0';
  signal bv : bit_vector(0 to 2) := "101";
  signal r : rec_t;
  signal t : time := 0 ns;
  signal re : real := 1.5;
  signal ch : character := 'a';
  signal y : std_logic;
begin
  dut : entity work.sub port map (a => sl, y => y);
  process begin
    wait for 1 ns; st <= busy; b <= true; i <= 7; sl <= '1'; v <= "1X0-ZW01"; u <= "1010"; bt <= '1'; r.f2 <= 5; t <= 3 ns; re <= -2.25; ch <= 'Z';
    wait for 1 ns; st <= done; i <= -100; n <= 12; v <= "00000011";
    wait;
  end process;
end;
